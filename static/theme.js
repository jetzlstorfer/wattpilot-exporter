(function () {
    const toggle = document.getElementById('themeToggle');
    if (!toggle) return;
    const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
    const setIcon = () => {
        const dark = document.documentElement.classList.contains('dark');
        document.getElementById('theme-glyph').setAttribute('href', `/static/app-icons.svg#${dark ? 'sun' : 'moon'}`);
        toggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    };
    setIcon();
    toggle.addEventListener('click', function () {
        const isDark = document.documentElement.classList.toggle('dark');
        if (isDark === darkMQ.matches) {
            localStorage.removeItem('theme');
        } else {
            localStorage.setItem('theme', isDark ? 'dark' : 'light');
        }
        setIcon();
    });
    darkMQ.addEventListener('change', function (e) {
        if (!localStorage.getItem('theme')) {
            if (e.matches) {
                document.documentElement.classList.add('dark');
            } else {
                document.documentElement.classList.remove('dark');
            }
            setIcon();
        }
    });
})();
