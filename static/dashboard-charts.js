(function () {
    const charts = [];

    function clear() {
        while (charts.length) charts.pop().destroy();
    }

    function options(rightUnit) {
        const dark = document.documentElement.classList.contains("dark");
        const color = dark ? "#9ca3af" : "#4b5563";
        const grid = dark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.10)";
        return {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: "index", intersect: false },
            plugins: {
                legend: { labels: { color, font: { family: "system-ui" } } },
                tooltip: {
                    backgroundColor: dark ? "#111827" : "#ffffff",
                    titleColor: dark ? "#f9fafb" : "#0f172a",
                    bodyColor: dark ? "#d1d5db" : "#334155",
                    borderColor: grid,
                    borderWidth: 1,
                },
            },
            scales: {
                x: { ticks: { color, maxRotation: 45, font: { size: 11 } }, grid: { color: grid } },
                y: {
                    type: "linear", position: "left", ticks: { color }, grid: { color: grid },
                    title: { display: true, text: "kWh", color },
                },
                y1: {
                    type: "linear", position: "right", ticks: { color }, grid: { drawOnChartArea: false },
                    title: { display: true, text: rightUnit, color },
                },
            },
        };
    }

    function render(snapshot) {
        clear();
        if (!snapshot) return;
        const sessions = snapshot.sessions || [];
        const sessionCanvas = document.getElementById("sessionsChart");
        if (sessionCanvas && sessions.length) {
            charts.push(new Chart(sessionCanvas, {
                type: "bar",
                data: {
                    labels: sessions.map((session) => session.endTime),
                    datasets: [
                        { label: "Energy (kWh)", data: sessions.map((session) => session.energy), backgroundColor: "rgba(59,130,246,0.7)", borderRadius: 5, yAxisID: "y" },
                        { label: "Cost (€)", data: sessions.map((session) => session.price), backgroundColor: "rgba(16,185,129,0.7)", borderRadius: 5, yAxisID: "y1" },
                    ],
                },
                options: options("€"),
            }));
        }
        const forecastCanvas = document.getElementById("forecastChart");
        if (forecastCanvas && snapshot.forecast?.Available) {
            const hours = snapshot.forecast.Hours || [];
            charts.push(new Chart(forecastCanvas, {
                data: {
                    labels: hours.map((hour) => hour.TimeLabel),
                    datasets: [
                        { type: "bar", label: "PV estimate (kWh)", data: hours.map((hour) => hour.PVKwh), backgroundColor: hours.map((hour) => hour.Recommended ? "rgba(16,185,129,0.85)" : "rgba(56,189,248,0.55)"), borderRadius: 5, yAxisID: "y" },
                        { type: "line", label: "Temperature (°C)", data: hours.map((hour) => hour.TemperatureC), borderColor: "rgba(251,191,36,0.95)", pointRadius: 3, tension: 0.35, yAxisID: "y1" },
                    ],
                },
                options: options("°C"),
            }));
        }
    }

    window.WattpilotCharts = { clear, render };
})();
