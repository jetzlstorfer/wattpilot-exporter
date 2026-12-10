window.WattpilotTheme = (function () {
    const system = matchMedia("(prefers-color-scheme: dark)");
    let choice;
    function apply(value) {
        choice = value === "dark" || value === "light" ? value : "system";
        document.documentElement.classList.toggle("dark", choice === "dark" || (choice === "system" && system.matches));
    }
    let stored;
    try { stored = localStorage.getItem("theme"); } catch { /* The system theme still works without storage. */ }
    apply(stored);
    system.addEventListener("change", () => apply(choice));
    window.addEventListener("storage", (event) => {
        if (event.key === "theme" || event.key === null) apply(event.newValue);
    });
    return { apply, get choice() { return choice; } };
})();
