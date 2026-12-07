---
version: 1
slug: "route-dashboard"
primary_target: "route:/dashboard"
related_targets: []
---

Dashboard route for daily mobile-first charging-history review; desktop is primarily used to select a month and download its Excel report.

The selected Session Ledger direction makes session rows the visualization: energy bars show relative kWh, official-rate amounts remain explicitly distinct from actual charging cost, and disclosure reveals session start, end, duration, energy, and amount. Foreground monthly energy and official-rate total before the newest-first ledger. Keep estimated margin and session count in a labeled, initially collapsed monthly-totals disclosure. Place weather/PV planning in a separate, initially collapsed disclosure after the ledger; expanded forecasts use neutral, unboxed groups rather than nested colored cards. Preserve the existing palette and ledger identity.

Preserve offline saved views, validated freshness states, month navigation, export availability rules, forecast/weather estimates, accessible disclosure controls, safe areas, mobile navigation, and light/dark themes. Do not invent charging cost or live charger control. The desktop header retains month selection and a prominent Excel export action.
