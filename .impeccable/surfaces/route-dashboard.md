---
version: 1
slug: "route-dashboard"
primary_target: "route:/dashboard"
related_targets: ["route:/charts","route:/settings","route:/info"]
---

Dashboard route (Operate mode) for daily mobile-first review of charging history; desktop is primarily used to select a month and download its Excel report. Related surfaces: /charts, /settings, /info share the same sky-over-paper world.

Chosen direction: Sun Almanac (grounded direction 4 of 7, seed 60dc25d1), picked by the owner from three browsable options (Sun Almanac, Live Tiles, Boarding Pass). A charging month is a sky: the sun's elevation on its arc is the month's Eco/PV share (overcast and setting in grey months, near zenith in sunny ones). A kWh | € pill switches the monthly figure and session rows together, defaulting to the official-rate claim in euros. Show just the percentage of sun, with a partly cloudy icon below 30%. The horizon keeps approximate battery fills and km of range without repeating the vehicle assumptions. Every charging day is a two-ink disc on a Monday-first calendar, sized by kWh, opening a day sheet with its sessions. Changing month makes the sun travel along its arc while the discs grow in.

Keep the session ledger newest first, More monthly totals (estimated margin, purchase cost, grid fee, official rate, charging hours) and the Weather and PV forecast (estimate) collapsed after it. Official-rate amount, purchase cost and estimated margin stay distinctly labelled; sun share means Eco mode (PV surplus), not measured solar output; estimates are never "km driven".

Preserve offline saved views, validated freshness states, month navigation (arrows, native select over the title, swipe), export availability rules, light (Foehn day) and dark (clear night) themes, safe areas, mobile bottom navigation and the desktop header navigation. No live charger control or real-time telemetry.

Unresolved: whether a visual month-picker grid (pies per month) should complement the native month select.
