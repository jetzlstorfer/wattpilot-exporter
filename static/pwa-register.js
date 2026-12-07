if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/service-worker.js").then((registration) => {
            const notice = () => {
                if (registration.waiting) window.WattpilotShell?.notice("An app update is ready. Save settings, then close and reopen all Wattpilot tabs to apply it.");
            };
            notice();
            registration.addEventListener("updatefound", () => registration.installing?.addEventListener("statechange", notice));
        }).catch((error) => {
            console.warn("Offline app setup failed", error);
            window.WattpilotShell?.notice("Offline app installation failed. Saved data is still on this device, but reopening offline may not work yet.");
        });
    });
}
