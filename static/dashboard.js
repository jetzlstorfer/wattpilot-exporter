let dashboardUnit = "eur";

function setupLiveSession(signal) {
    const trigger = document.getElementById("live-open");
    const remember = document.getElementById("live-remember");
    if (!trigger || !remember || !window.WattpilotLive) return;
    const sheet = document.getElementById("live-session");
    const form = document.getElementById("live-connect");
    const serial = document.getElementById("live-serial");
    const password = document.getElementById("live-password");
    const saveStatus = document.getElementById("live-save-status");
    const retry = document.getElementById("live-retry");
    const forget = document.getElementById("live-forget");
    const status = document.getElementById("live-status");
    const readings = document.getElementById("live-readings");
    const disconnect = document.getElementById("live-disconnect");
    const cells = [...readings.querySelectorAll("[data-live]")];
    const share = document.getElementById("live-share");
    const caption = document.getElementById("live-caption");
    const disc = document.getElementById("live-disc");
    const sector = document.getElementById("live-sector");
    const time = document.getElementById("live-time");
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Vienna", timeStyle: "medium" });
    const storage = window.WattpilotOfflineStorage;
    const app = window.WattpilotLocal;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("wattpilot-live") : null;
    let close, saved, generation = 0;

    function reset(error = "") {
        close?.();
        close = null;
        form.hidden = !!saved?.secret;
        serial.value = password.value = "";
        remember.disabled = !saved;
        forget.hidden = retry.hidden = !saved?.secret;
        forget.disabled = false;
        saveStatus.textContent = "";
        disconnect.hidden = readings.hidden = true;
        status.textContent = error;
        status.classList.toggle("is-error", !!error);
        share.textContent = caption.textContent = time.textContent = "";
        sector.removeAttribute("stroke-dasharray");
        for (const cell of cells) cell.textContent = "";
    }
    function render(values) {
        readings.hidden = false;
        const state = ["Unknown", "Unplugged", "Charging", "Plugged in", "Charge complete", "Charger error"][values.car] || "Connected";
        if (status.textContent !== state) status.textContent = state;
        const percent = values.share == null ? null : values.share * 100;
        disc.toggleAttribute("hidden", percent == null);
        if (percent != null) sector.setAttribute("stroke-dasharray", `${percent} 100`);
        share.textContent = percent == null ? "—" : percent > 0 && percent < 0.01
            ? "<0.01%" : `${Number(percent.toFixed(2))}%`;
        caption.textContent = values.wh === 0 ? "No energy charged yet" : percent == null
            ? "Solar share unavailable" : values.car === 1 ? "Solar last session" : "Solar this session";
        for (const cell of cells) {
            const value = values[cell.dataset.live];
            cell.textContent = value == null ? "—" : (value / 1000).toFixed(3);
        }
        time.textContent = `Updated ${clock.format(new Date())} (Vienna)`;
    }
    function discard() {
        generation++;
        saved = null;
        reset();
    }
    function dismiss() {
        discard();
        sheet.close();
    }
    async function updateSignIn(credentials) {
        if (!sheet.open) return;
        const active = generation;
        let next;
        try {
            next = await storage.saveLive(saved, credentials);
        } catch {
            if (active !== generation) return;
            if (credentials) saveStatus.textContent = "Could not save this sign-in. Reopen the panel to try again.";
            else reset("Could not forget the charger. Reopen the panel to try again.");
            return;
        }
        if (!signal.aborted) channel?.postMessage({ scope: next.scope, revision: next.revision });
        if (active !== generation) return;
        saved = next;
        if (close) forget.hidden = false;
        else reset(status.textContent);
        if (!credentials) serial.focus();
    }
    function connect(credentials, save = false) {
        if (!navigator.onLine) return reset("You’re offline. Connect to the internet and try again.");
        status.classList.remove("is-error");
        status.textContent = "Connecting to Wattpilot…";
        form.hidden = retry.hidden = true;
        disconnect.hidden = false;
        disconnect.focus({ preventScroll: true });
        close = window.WattpilotLive(credentials.serial, credentials.password, render, reset, {
            secret: credentials.secret, onAuthenticated: save ? updateSignIn : undefined,
        });
        serial.value = password.value = "";
    }
    async function open() {
        discard();
        form.reset();
        const active = generation;
        form.hidden = true;
        if (!sheet.open) sheet.showModal();
        await app.ready;
        if (active !== generation || !sheet.open) return;
        let current;
        try {
            current = await storage.readLive(app.get()?.scope);
        } catch {
            if (active === generation) {
                remember.checked = false;
                reset("Saved sign-in unavailable. You can still connect without saving.");
            }
            return;
        }
        if (active !== generation || !sheet.open) return;
        saved = current;
        reset();
        if (saved.secret) connect(saved);
    }
    trigger.hidden = false;
    trigger.addEventListener("click", open, { signal });
    document.getElementById("live-close").addEventListener("click", dismiss, { signal });
    sheet.addEventListener("click", event => { if (event.target === sheet) dismiss(); }, { signal });
    sheet.addEventListener("close", () => { if (!sheet.open) discard(); }, { signal });
    disconnect.addEventListener("click", () => { reset(); (saved?.secret ? retry : serial).focus(); }, { signal });
    retry.addEventListener("click", open, { signal });
    forget.addEventListener("click", () => {
        reset();
        retry.hidden = true;
        forget.disabled = true;
        void updateSignIn(null);
    }, { signal });
    form.addEventListener("submit", event => {
        event.preventDefault();
        connect({ serial: serial.value, password: password.value }, !remember.disabled && remember.checked);
    }, { signal });
    window.addEventListener("offline", () => { if (close) reset("You’re offline. Reconnect when back online."); }, { signal });
    window.addEventListener("pagehide", dismiss, { signal });
    signal.addEventListener("abort", dismiss, { once: true });
    let scope = app.get()?.scope;
    const unsubscribe = app.subscribe(profile => {
        if (scope && scope !== profile?.scope) dismiss();
        scope = profile?.scope;
    });
    channel?.addEventListener("message", ({ data }) => {
        if (sheet.open && data?.scope === scope && (!saved || data.revision > saved.revision)) dismiss();
    });
    signal.addEventListener("abort", () => channel?.close(), { once: true });
    signal.addEventListener("abort", unsubscribe, { once: true });
    return function place(content) {
        // Live controls belong to the shell, never to a saved month.
        (content.querySelector(".sun-share") || content.querySelector(".stage-copy"))?.append(trigger);
    };
}

window.WattpilotDashboard = function (signal) {
    const app = window.WattpilotLocal;
    const content = document.getElementById("dashboard-content");
    const empty = content.innerHTML;
    const placeLive = setupLiveSession(signal);
    if (!app.get()) placeLive?.(content);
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
            placeLive?.(content);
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
