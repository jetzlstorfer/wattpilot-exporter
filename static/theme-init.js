(function () {
    let stored;
    try { stored = localStorage.getItem("theme"); } catch { /* The system theme still works without storage. */ }
    if (stored === "dark" || (!stored && matchMedia("(prefers-color-scheme: dark)").matches)) {
        document.documentElement.classList.add("dark");
    }
})();
