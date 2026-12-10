let dashboardUnit = "eur";

window.WattpilotDashboard = function (signal) {
    const app = window.WattpilotLocal;
    const content = document.getElementById("dashboard-content");
    const empty = content.innerHTML;
    const validMonth = (month) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let month = new URLSearchParams(location.search).get("date") || app.viennaMonth();
    let lastMarkup, opener;
    function showUnit(unit) {
        dashboardUnit = unit;
        content.dataset.unit = unit;
        for (const button of content.querySelectorAll("[data-unit-choice]")) {
            button.setAttribute("aria-pressed", String(button.dataset.unitChoice === unit));
        }
    }
    function render(saved) {
        if (signal.aborted) return;
        const view = saved?.bundle?.views[month];
        const markup = view?.markup || empty;
        if (markup !== lastMarkup) {
            const open = document.getElementById("day-sheet");
            const openDayNumber = open?.open ? open.dataset.day : null;
            const focusedUnit = document.activeElement?.dataset.unitChoice;
            // Fragments originate only from same-origin Go html/template, never a backup.
            content.innerHTML = markup;
            lastMarkup = markup;
            showUnit(dashboardUnit);
            // A refresh must not silently drop an open day sheet or the keyboard focus inside it.
            if (openDayNumber) {
                const cell = content.querySelector(`.cal-cell[data-day="${CSS.escape(openDayNumber)}"]`);
                if (cell) openDay(openDayNumber, cell, true);
                else document.getElementById("month-title")?.focus({ preventScroll: true });
            } else if (focusedUnit) {
                content.querySelector(`[data-unit-choice="${CSS.escape(focusedUnit)}"]`)?.focus({ preventScroll: true });
            }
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
        const download = document.getElementById("download-month");
        if (download) download.disabled = !saved?.data || !navigator.onLine || !view;
        if (!view) {
            document.getElementById("empty-detail").textContent = saved?.data
                ? "This month is not saved on this device. Full history is available in Settings."
                : saved?.key ? "Your key is saved. This month's sessions load automatically when connected."
                    : "Add your Wattpilot export key in Settings to get started. No app account is needed.";
        }
        for (const note of content.querySelectorAll(".saved-forecast-note")) note.hidden = false;
        // Forecast markup from an earlier shell version is dropped until the next refresh replaces it.
        if (saved?.forecast?.markupVersion === app.markupVersion && view) {
            const panel = document.getElementById("forecast-panel");
            if (panel.dataset.revision !== saved.forecast.fetchedAt) {
                panel.innerHTML = saved.forecast.markup;
                panel.dataset.revision = saved.forecast.fetchedAt;
                for (const note of panel.querySelectorAll(".saved-forecast-note")) {
                    note.hidden = false;
                    note.textContent = `Forecast checked ${app.formatTime(new Date(saved.forecast.fetchedAt))}. Saved on this device, not live weather.`;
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

    function closeSheet(sheet) {
        if (!sheet?.open || sheet.dataset.closing) return;
        sheet.dataset.closing = "1";
        sheet.classList.remove("is-open");
        const done = () => {
            if (!sheet.dataset.closing) return;
            delete sheet.dataset.closing;
            sheet.close();
        };
        if (reduce.matches) done();
        else {
            sheet.addEventListener("transitionend", done, { once: true });
            setTimeout(done, 520);
        }
    }
    function openDay(day, trigger, instant = false) {
        const template = content.querySelector(`template#day-${CSS.escape(String(day))}`);
        const sheet = document.getElementById("day-sheet");
        if (!template || !sheet) return;
        sheet.dataset.day = String(day);
        const body = sheet.querySelector("#day-body");
        body.replaceChildren(template.content.cloneNode(true));
        body.scrollTop = 0;
        const sky = body.querySelector(".day-sky");
        if (sky) window.WattpilotSky?.paintDay(sky, Number(template.dataset.sun) || 0);
        for (const cell of content.querySelectorAll(".cal-cell.is-selected")) cell.classList.remove("is-selected");
        content.querySelector(`.cal-cell[data-day="${CSS.escape(String(day))}"]`)?.classList.add("is-selected");
        if (!sheet.open) {
            opener = trigger || document.activeElement;
            delete sheet.dataset.closing;
            sheet.showModal();
            if (instant) sheet.classList.add("is-open");
            else requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
        }
        body.querySelector("[data-close-sheet]")?.focus({ preventScroll: true });
    }

    const unsubscribe = app.subscribe(render);
    content.addEventListener("change", (event) => {
        if (event.target.id === "month-select") navigate(event.target.value);
    }, { signal });
    content.addEventListener("click", (event) => {
        const unit = event.target.closest("[data-unit-choice]");
        if (unit) { showUnit(unit.dataset.unitChoice); return; }
        const link = event.target.closest("a[data-month]");
        if (link && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            navigate(link.dataset.month);
            return;
        }
        const sheet = event.target.closest("#day-sheet");
        if (sheet) {
            const target = event.target.closest("[data-day-nav]");
            if (target) openDay(target.dataset.dayNav);
            else if (event.target === sheet || event.target.closest("[data-close-sheet]")) closeSheet(sheet);
            return;
        }
        const cell = event.target.closest(".cal-cell[data-day]");
        if (cell) openDay(cell.dataset.day, cell);
    }, { signal });
    content.addEventListener("cancel", (event) => {
        if (event.target.id !== "day-sheet") return;
        event.preventDefault();
        closeSheet(event.target);
    }, { signal, capture: true });
    content.addEventListener("close", (event) => {
        if (event.target.id !== "day-sheet") return;
        for (const cell of content.querySelectorAll(".cal-cell.is-selected")) cell.classList.remove("is-selected");
        if (opener?.isConnected) opener.focus({ preventScroll: true });
        opener = null;
    }, { signal, capture: true });

    // A horizontal swipe across the sky steps to the neighbouring month; the arrows stay the accessible path.
    let swipe = null;
    content.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse" || !event.target.closest(".sky-field") || event.target.closest("a, button, select")) return;
        swipe = { x: event.clientX, y: event.clientY, id: event.pointerId };
    }, { signal });
    content.addEventListener("pointerup", (event) => {
        if (!swipe || swipe.id !== event.pointerId) return;
        const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
        swipe = null;
        if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
        const link = document.getElementById(dx > 0 ? "prev-month" : "next-month");
        if (link && !link.hidden && validMonth(link.dataset.month)) navigate(link.dataset.month);
    }, { signal });
    content.addEventListener("pointercancel", () => { swipe = null; }, { signal });

    signal.addEventListener("abort", () => {
        unsubscribe();
        const sheet = document.getElementById("day-sheet");
        if (sheet?.open) sheet.close();
    }, { once: true });
    return (url) => {
        if (url.pathname !== "/dashboard") return false;
        navigate(url.searchParams.get("date") || app.viennaMonth(), false);
        return true;
    };
};
