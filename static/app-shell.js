(function () {
    const panel = document.getElementById("sync-panel");
    const trigger = document.getElementById("sync-menu-toggle");
    const menu = document.getElementById("sync-menu");
    const close = document.getElementById("sync-menu-close");
    const syncButton = document.getElementById("sync-now");
    const clearButton = document.getElementById("clear-data");
    let state = { snapshot: null, verified: false, busy: false, checking: true, clearing: false, canSync: true };

    function setText(id, text) {
        const element = document.getElementById(id);
        if (element.textContent !== text) element.textContent = text;
    }

    function notice(message) {
        for (const id of ["device-notice", "sync-device-notice"]) {
            setText(id, message);
            document.getElementById(id).hidden = !message;
        }
    }

    function updateSync(changes = {}) {
        state = { ...state, ...changes };
        const online = navigator.onLine;
        const view = window.WattpilotSyncStatus.derive({ ...state, online });
        const label = state.clearing ? "Clearing offline copy" : view.label;
        panel.dataset.state = view.state;
        panel.dataset.connection = online ? "online" : "offline";
        const status = `Synchronization: ${label}, ${online ? "online" : "offline"}`;
        trigger.setAttribute("aria-label", status);
        trigger.title = status;
        trigger.setAttribute("aria-busy", String(view.state === "syncing" || state.clearing));
        document.getElementById("sync-glyph").setAttribute("href", `#sync-${view.icon}`);
        setText("sync-status", label);
        setText("sync-detail", view.detail);
        setText("sync-announcement", `${label}. ${view.detail}`);
        setText("sync-updated", state.snapshot?.dataUpdatedLabel || "Not yet known");
        setText("connection-status", online ? "Online" : "Offline");
        syncButton.disabled = !online || state.busy || state.clearing || state.refreshState === "refreshing" || !state.canSync;
        syncButton.textContent = view.state === "syncing" ? "Syncing..." : "Sync now";
        clearButton.disabled = state.clearing;
        for (const button of document.querySelectorAll("[data-export-month]")) {
            button.disabled = !online || !state.snapshot;
        }
        for (const note of document.querySelectorAll("[data-online-note]")) note.hidden = online;
        for (const link of document.querySelectorAll("[data-online-only]")) {
            if (!online) {
                link.setAttribute("aria-disabled", "true");
                link.title = "Available when connected";
            } else if (link.getAttribute("aria-disabled") === "true") {
                link.removeAttribute("aria-disabled");
                link.removeAttribute("title");
            }
        }
    }

    // The native popover provides Escape, light-dismiss and focus restoration, like Splitty.
    if (typeof menu.showPopover === "function") {
        menu.addEventListener("toggle", (event) => {
            trigger.setAttribute("aria-expanded", String(event.newState === "open"));
        });
    } else {
        menu.hidden = true;
        const toggle = (open, restoreFocus = true) => {
            menu.hidden = !open;
            trigger.setAttribute("aria-expanded", String(open));
            if (open) close.focus();
            else if (restoreFocus) trigger.focus();
        };
        trigger.addEventListener("click", () => toggle(menu.hidden));
        close.addEventListener("click", () => toggle(false));
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && !menu.hidden) toggle(false);
        });
        document.addEventListener("click", (event) => {
            if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) toggle(false, false);
        });
    }
    const header = document.querySelector(".app-header");
    // The header floats on each page's sky; the sky reserves exactly its height, including notices.
    const alignMenu = () => {
        const box = header.getBoundingClientRect();
        document.documentElement.style.setProperty("--app-header-bottom", `${box.bottom}px`);
        document.documentElement.style.setProperty("--app-header-h", `${Math.ceil(box.height)}px`);
    };
    // iPhone safe-area changes resize padding, not the content box.
    new ResizeObserver(alignMenu).observe(header, { box: "border-box" });
    alignMenu();

    document.addEventListener("click", (event) => {
        if (event.target.closest("a[data-online-only]") && !navigator.onLine) {
            event.preventDefault();
            notice("This page needs a connection. Your saved dashboard is still available.");
        }
    });
    window.addEventListener("online", () => updateSync());
    window.addEventListener("offline", () => updateSync({ verified: false }));
    setInterval(() => { if (!document.hidden) updateSync(); }, 15_000);
    window.WattpilotShell = {
        updateSync, notice,
        closeMenu: () => {
            if (typeof menu.hidePopover === "function") menu.hidePopover();
            else {
                menu.hidden = true;
                trigger.setAttribute("aria-expanded", "false");
            }
        },
    };
    updateSync();
})();
