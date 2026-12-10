window.WattpilotAppearance = function (options, signal) {
    const theme = window.WattpilotTheme;
    const reflect = () => { options.querySelector(`input[value="${theme.choice}"]`).checked = true; };
    reflect();
    window.addEventListener("storage", reflect, { signal });
    options.addEventListener("change", (event) => {
        theme.apply(event.target.value);
        try {
            if (theme.choice === "system") localStorage.removeItem("theme");
            else localStorage.setItem("theme", theme.choice);
        } catch {
            window.WattpilotShell.notice("Appearance changed for this tab, but the browser could not save it.");
        }
    }, { signal });
};
