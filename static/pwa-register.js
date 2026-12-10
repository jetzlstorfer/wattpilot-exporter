if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/service-worker.js").then((registration) => {
            // Build the notice here so this compatible asset release also works with older cached shells.
            const banner = Object.assign(document.createElement("div"), {
                id: "app-update-notice", className: "device-notice wrap", hidden: true,
            });
            banner.setAttribute("role", "status");
            const content = Object.assign(document.createElement("div"), { className: "app-update-content" });
            const message = Object.assign(document.createElement("span"), {
                id: "app-update-message",
                textContent: "An app update is ready. Save settings in all tabs before updating. This tab will reload.",
            });
            const button = Object.assign(document.createElement("button"), {
                id: "apply-app-update", type: "button", className: "btn btn-sun btn-sm", textContent: "Apply update",
            });
            content.append(message, button);
            banner.append(content);
            document.getElementById("device-notice").after(banner);
            let applying = false;
            let timeout;
            const failed = () => {
                applying = false;
                clearTimeout(timeout);
                button.disabled = false;
                button.textContent = "Retry update";
                message.textContent = "The app update could not be applied. Try again, or close and reopen all Wattpilot tabs.";
            };
            navigator.serviceWorker.addEventListener("controllerchange", () => {
                if (!applying) return;
                applying = false;
                clearTimeout(timeout);
                window.location.reload();
            });
            button.addEventListener("click", () => {
                if (applying) return;
                const worker = registration.waiting;
                if (!worker) {
                    message.textContent = "The app has already updated. Reload this tab to use the latest version.";
                    window.location.reload();
                    return;
                }
                applying = true;
                button.disabled = true;
                button.textContent = "Applying update...";
                timeout = setTimeout(failed, 15000);
                try {
                    worker.postMessage({ type: "SKIP_WAITING" });
                } catch (error) {
                    console.warn("App update activation failed", error);
                    failed();
                }
            });
            const notice = () => {
                if (registration.waiting) banner.hidden = false;
            };
            notice();
            const watchInstalling = () => registration.installing?.addEventListener("statechange", notice);
            watchInstalling();
            registration.addEventListener("updatefound", watchInstalling);
        }).catch((error) => {
            console.warn("Offline app setup failed", error);
            window.WattpilotShell?.notice("Offline app installation failed. Saved data is still on this device, but reopening offline may not work yet.");
        });
    });
}
