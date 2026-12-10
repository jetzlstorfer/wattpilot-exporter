window.WattpilotDeviceShare = (() => {
    let incoming, receive;
    function consumeFragment() {
        if (location.pathname !== "/settings" || !location.hash.startsWith("#connect=")) return;
        const encoded = location.hash.slice("#connect=".length);
        history.replaceState(history.state, "", location.pathname + location.search);
        // A percent-encoded UTF-8 character takes at most nine bytes per UTF-16 code unit.
        incoming = encoded.length <= 2048 * 9 ? encoded : "";
        receive?.();
    }
    consumeFragment();
    window.addEventListener("hashchange", consumeFragment);

    return (main, signal) => {
        const section = main.querySelector("#device-share");
        if (!section) { incoming = undefined; return; }
        const app = window.WattpilotLocal;
        const input = main.querySelector("#wattpilot-key");
        const received = main.querySelector("#shared-key-status");
        const toggle = section.querySelector("#share-toggle");
        const panel = section.querySelector("#share-panel");
        const code = section.querySelector("#share-qr");
        const status = section.querySelector("#share-status");
        let scope, generation = 0, prefilled = false;
        const setupLink = () => `${location.origin}/settings#connect=${encodeURIComponent(app.get().key)}`;

        function hide() {
            generation++;
            panel.hidden = true;
            code.replaceChildren();
            toggle.setAttribute("aria-expanded", "false");
            toggle.textContent = "Show private QR code";
            status.textContent = "";
        }
        function discardSharedInput() {
            if (prefilled) input.value = "";
            prefilled = false;
            received.textContent = "";
        }
        input.addEventListener("input", () => { prefilled = false; received.textContent = ""; }, { signal });
        receive = () => {
            if (incoming === undefined || !app.get()) return;
            const encoded = incoming;
            incoming = undefined;
            discardSharedInput();
            try {
                const key = app.validateKey(decodeURIComponent(encoded));
                if (app.get().key === key && !app.get().reconnectPending) {
                    received.textContent = "This device already uses the shared key. Nothing has changed.";
                    return;
                }
                input.value = key;
                prefilled = true;
                received.textContent = "Shared key ready. Save it to connect this device, or leave Settings to discard it.";
            } catch {
                received.textContent = "This setup link is invalid. Scan a new code or enter the Wattpilot export link.";
            }
        };
        const unsubscribe = app.subscribe((saved) => {
            section.hidden = !saved?.key;
            if (scope !== saved?.scope || !saved) {
                hide();
                discardSharedInput();
                scope = saved?.scope;
            }
            receive();
        });
        toggle.addEventListener("click", async () => {
            if (!panel.hidden) { hide(); return; }
            if (!app.get()?.key) return;
            const active = ++generation;
            panel.hidden = false;
            toggle.setAttribute("aria-expanded", "true");
            toggle.textContent = "Hide private QR code";
            try {
                const { qrcode } = await import("./vendor/qrcode-generator.js");
                if (active !== generation) return;
                const link = setupLink();
                if (link.length > 2953) {
                    status.textContent = "This setup link is too long for a QR code. Copy the private link instead.";
                    return;
                }
                const qr = qrcode(0, link.length > 2331 ? "L" : "M");
                qr.addData(link, "Byte");
                qr.make();
                const image = new Image();
                image.alt = "Private QR code to connect another device to this Wattpilot";
                image.src = qr.createDataURL(3);
                code.replaceChildren(image);
            } catch {
                if (active === generation) status.textContent = "Could not create the QR code. Copy the private link instead.";
            }
        }, { signal });
        section.querySelector("#copy-setup-link").addEventListener("click", async () => {
            if (panel.hidden || !app.get()?.key) return;
            const active = generation;
            try {
                await navigator.clipboard.writeText(setupLink());
                if (active === generation) status.textContent = "Private setup link copied.";
            } catch {
                if (active === generation) status.textContent = "Clipboard unavailable. Scan the code or enter the export link on the other device.";
            }
        }, { signal });
        window.addEventListener("pagehide", () => { hide(); discardSharedInput(); }, { signal });
        document.addEventListener("visibilitychange", () => { if (document.hidden) hide(); }, { signal });
        signal.addEventListener("abort", () => {
            hide();
            discardSharedInput();
            incoming = receive = undefined;
            unsubscribe();
        }, { once: true });
        return () => prefilled;
    };
})();
