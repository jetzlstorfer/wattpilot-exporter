(function () {
    let main = document.querySelector("main[data-page]");
    if (!main || !window.WattpilotShell) return;
    const routes = new Map([
        ["/dashboard", "dashboard"], ["/charts", "charts"], ["/settings", "settings"], ["/info", "info"],
    ]);
    const shellVersion = document.querySelector('meta[name="wattpilot-shell"]').content;
    const navigation = document.getElementById("app-navigation");
    const notice = document.getElementById("navigation-notice");
    const scrollPositions = new Map();
    let displayedURL = new URL(location.href);
    let displayedEntry = history.state?.wattpilotEntry || String(Date.now());
    const entryPrefix = displayedEntry;
    let entryID = 0;
    let pageController;
    let restoreMonth;
    let pending;
    let settingsDraft;
    history.replaceState({ ...history.state, wattpilotEntry: displayedEntry }, "", location.href);

    function mount() {
        pageController = new AbortController();
        const signal = pageController.signal;
        restoreMonth = undefined;
        if (main.dataset.page === "dashboard") {
            restoreMonth = window.WattpilotDashboard(signal);
        } else {
            if (main.dataset.page === "charts") window.WattpilotChartPage(signal);
            if (main.dataset.page === "settings") window.WattpilotSettings(signal);
        }
    }

    function rememberScroll() {
        if (location.href !== displayedURL.href) return;
        const scroll = [window.scrollX, window.scrollY];
        scrollPositions.set(displayedEntry, scroll);
        history.replaceState({ ...history.state, wattpilotScroll: scroll }, "", location.href);
    }

    function savedScroll() {
        return scrollPositions.get(history.state?.wattpilotEntry) || history.state?.wattpilotScroll || [0, 0];
    }

    function setURL(href, replace = false) {
        rememberScroll();
        if (replace) history.replaceState(history.state, "", href);
        else history.pushState({ wattpilotEntry: `${entryPrefix}:${++entryID}`, wattpilotScroll: [0, 0] }, "", href);
        displayedURL = new URL(location.href);
        displayedEntry = history.state?.wattpilotEntry;
    }

    function setBusy(busy, url) {
        main.setAttribute("aria-busy", String(busy));
        for (const link of navigation.querySelectorAll("a")) {
            if (busy && new URL(link.href).pathname === url.pathname) link.setAttribute("aria-busy", "true");
            else link.removeAttribute("aria-busy");
        }
    }

    function cancelNavigation() {
        pending?.abort();
        pending = undefined;
        setBusy(false);
    }

    function position(url, scroll, focus) {
        const target = url.hash ? document.getElementById(decodeURIComponent(url.hash.slice(1))) : null;
        if (focus) {
            const heading = target || main.querySelector("h1") || main;
            heading.setAttribute("tabindex", "-1");
            heading.focus({ preventScroll: true });
        }
        if (target) target.scrollIntoView();
        else window.scrollTo(...scroll);
    }

    async function navigate(href, { mode = "push", body, refresh = false, preserveScroll = false, focus = true } = {}) {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin || !routes.has(url.pathname)) {
            location.assign(url.href);
            return false;
        }
        cancelNavigation();
        notice.hidden = true;
        const scroll = mode === "pop" ? savedScroll()
            : preserveScroll ? [window.scrollX, window.scrollY] : [0, 0];
        if (!body && !refresh && url.pathname === displayedURL.pathname && url.search === displayedURL.search) {
            if (mode !== "pop" && url.href !== displayedURL.href) setURL(url.href, mode === "replace");
            displayedURL = url;
            displayedEntry = history.state?.wattpilotEntry;
            window.WattpilotShell.closeMenu();
            position(url, scroll, focus);
            return true;
        }
        if (mode !== "pop") rememberScroll();
        const request = new AbortController();
        pending = request;
        setBusy(true, url);
        try {
            const response = await fetch(url.href, {
                method: body ? "POST" : "GET", body,
                cache: "no-store", credentials: "same-origin", redirect: "manual",
                headers: { Accept: "text/html", "X-Wattpilot-Navigation": "1" },
                signal: AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]),
            });
            if (request.signal.aborted) return false;
            if (response.type === "opaqueredirect" || response.status === 401) {
                throw new Error("The host still requires sign-in. Public app pages must allow anonymous access; this is a hosting configuration problem.");
            }
            if (response.status === 403) throw new Error("The host denied access (HTTP 403). Public app pages must allow anonymous access.");
            if (response.redirected) throw new Error("Unexpected redirect. The app host must allow public shells.");
            if (!response.ok) throw new Error(`The server returned HTTP ${response.status}.`);
            if (!response.headers.get("Content-Type")?.includes("text/html")) {
                throw new Error("The server did not return an app page.");
            }
            const next = new DOMParser().parseFromString(await response.text(), "text/html");
            if (request.signal.aborted) return false;
            let nextMain = next.querySelector("main[data-page]");
            if (!nextMain || nextMain.dataset.page !== routes.get(url.pathname)) {
                throw new Error("The server returned an unexpected page.");
            }
            if (next.querySelector('meta[name="wattpilot-shell"]')?.content !== shellVersion ||
                !next.getElementById("sync-panel")) {
                location.assign(url.href);
                return false;
            }
            for (const data of nextMain.querySelectorAll('script[type="application/json"]')) {
                JSON.parse(data.textContent);
            }
            if (request.signal.aborted) return false;

            // Like splittY's tab switch: keep the shell mounted and commit a ready screen in one task.
            pageController.abort();
            if (main.dataset.page === "settings") settingsDraft = main;
            if (nextMain.dataset.page === "settings" && settingsDraft?.dataset.scope === window.WattpilotLocal.get()?.scope) {
                nextMain = settingsDraft;
            }
            if (mode !== "pop") setURL(url.href, mode === "replace");
            displayedURL = new URL(location.href);
            displayedEntry = history.state?.wattpilotEntry;
            main.replaceWith(nextMain);
            main = nextMain;
            document.title = next.title;
            for (const link of navigation.querySelectorAll("a")) {
                if (new URL(link.href).pathname === url.pathname) link.setAttribute("aria-current", "page");
                else link.removeAttribute("aria-current");
            }
            window.WattpilotShell.closeMenu();
            mount();
            position(url, scroll, focus);
            return true;
        } catch (error) {
            if (request.signal.aborted) return false;
            console.warn("Unable to open app page", error);
            notice.textContent = `Could not ${body ? "save settings" : "open this page"}. ${error.message} Your current screen has been kept. Please try again.`;
            notice.hidden = false;
            if (mode === "pop") {
                history.replaceState({ ...history.state, wattpilotEntry: displayedEntry }, "", displayedURL.href);
            }
            return false;
        } finally {
            if (pending === request) {
                pending = undefined;
                setBusy(false);
            }
        }
    }

    window.WattpilotNavigation = {
        navigate,
        setURL: (href, replace) => { if (!replace) cancelNavigation(); setURL(href, replace); },
        refresh: () => pending ? Promise.resolve(null)
            : navigate(location.href, { mode: "replace", refresh: true, preserveScroll: true, focus: false }),
    };

    document.addEventListener("click", (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest("a[href]");
        if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
        const url = new URL(link.href, location.href);
        if (url.origin !== location.origin || !routes.has(url.pathname)) return;
        if (main.dataset.page === "dashboard" && link.hasAttribute("data-month")) return;
        event.preventDefault();
        void navigate(url.href);
    });

    history.scrollRestoration = "manual";
    window.addEventListener("scroll", () => {
        // Keep scroll sampling in memory: per-frame replaceState can hit Safari's history rate limit.
        if (location.href === displayedURL.href) scrollPositions.set(displayedEntry, [window.scrollX, window.scrollY]);
    }, { passive: true });
    window.addEventListener("popstate", () => {
        const url = new URL(location.href);
        if (url.pathname === displayedURL.pathname &&
            (url.search === displayedURL.search || restoreMonth?.(url))) {
            cancelNavigation();
            displayedURL = url;
            displayedEntry = history.state?.wattpilotEntry;
            const scroll = savedScroll();
            requestAnimationFrame(() => {
                if (displayedURL.href === url.href) position(url, scroll, false);
            });
            return;
        }
        void navigate(url.href, { mode: "pop" });
    });
    window.addEventListener("hashchange", () => { displayedURL = new URL(location.href); });
    mount();
})();
