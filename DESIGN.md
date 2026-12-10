---
name: Wattpilot
description: "Sun Almanac: a charging month is a sky, and every charging day is a two-ink disc on an almanac calendar."
colors:
  sun: "#ffc21a"
  sun-pale: "#ffe68c"
  sun-glint: "#fff6d6"
  sun-wash: "#fff3c4"
  sun-wash-night: "#3a3424"
  dusk: "#3b2f91"
  dusk-night: "#9c94f5"
  dusk-wash: "#eeedfb"
  dusk-wash-night: "#1e2858"
  sky-overcast: "#2b4c8f"
  sky-foehn: "#1b5fd0"
  sky-zenith: "#1356d6"
  sky-horizon: "#86c0f5"
  sky-empty: "#22337c"
  sky-night: "#0a1230"
  on-sky: "#ffffff"
  band: "#3b2f91"
  band-night: "#070a20"
  band-ink-2: "#d6d2f7"
  ridge-far: "#4e5bc0"
  ridge-far-night: "#151c4c"
  snow-night: "#a9b4e6"
  cloud-1: "#f1f5fc"
  cloud-2: "#cbd7ea"
  ink: "#0f1a3a"
  ink-fixed: "#0f1a3a"
  ink-night: "#e9eeff"
  ink-2: "#3e4770"
  ink-2-night: "#bac3e6"
  ink-3: "#5b6390"
  ink-3-night: "#9aa4cf"
  paper: "#ffffff"
  paper-night: "#0e1736"
  paper-2: "#f3f6fd"
  paper-2-night: "#131e45"
  well: "#e7effc"
  well-night: "#16214a"
  rule: "#dce1ef"
  rule-night: "#27325f"
  rule-strong-night: "#c9d1f2"
  danger: "#b42318"
  danger-night: "#ff9c8f"
typography:
  display: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "clamp(3rem, 14.5vw, 5.6rem)", fontWeight: 800, lineHeight: 0.88, letterSpacing: "-0.04em", fontFeature: '"tnum", "lnum"' }
  display-amount: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "clamp(2.2rem, 10.4vw, 4.2rem)", fontWeight: 800, lineHeight: 0.88, letterSpacing: "-0.04em", fontFeature: '"tnum", "lnum"' }
  headline: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "clamp(2.3rem, 10.5vw, 4.6rem)", fontWeight: 800, lineHeight: 0.95, letterSpacing: "-0.035em" }
  month: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "clamp(1.5rem, 6.6vw, 2.5rem)", fontWeight: 750, lineHeight: 1.05, letterSpacing: "-0.02em" }
  title: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "1.55rem", fontWeight: 760, lineHeight: 1.12, letterSpacing: "-0.02em" }
  title-sm: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "1.18rem", fontWeight: 720, lineHeight: 1.2, letterSpacing: "-0.01em" }
  figure: { fontFamily: "Bricolage Grotesque, Segoe UI Variable Display, system-ui, sans-serif", fontSize: "1.02rem", fontWeight: 700, lineHeight: 1.25, fontFeature: '"tnum"' }
  body: { fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif", fontSize: "1rem", fontWeight: 400, lineHeight: 1.5 }
  label: { fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif", fontSize: "0.875rem", fontWeight: 500, lineHeight: 1.35, letterSpacing: "0.01em" }
  label-caps: { fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif", fontSize: "0.78rem", fontWeight: 700, lineHeight: 1, letterSpacing: "0.08em" }
  button: { fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif", fontSize: "0.98rem", fontWeight: 700, lineHeight: 1.1 }
rounded:
  tick: "3px"
  bar: "7px"
  row: "12px"
  field: "14px"
  panel: "16px"
  sheet: "26px"
  pill: "999px"
  circle: "50%"
spacing:
  gutter-narrow: "14px"
  gutter: "18px"
  gutter-tablet: "32px"
  gutter-desktop: "44px"
  gap: "10px"
  stack: "14px"
  section: "40px"
  block: "52px"
components:
  button-sun: { backgroundColor: "{colors.sun}", textColor: "{colors.ink-fixed}", typography: "{typography.button}", rounded: "{rounded.pill}", padding: "0 20px", height: "48px" }
  button-sun-hover: { backgroundColor: "#ffcd45" }
  button-line: { backgroundColor: "transparent", textColor: "{colors.dusk}", typography: "{typography.button}", rounded: "{rounded.pill}", padding: "0 20px", height: "48px" }
  button-line-hover: { backgroundColor: "{colors.dusk-wash}" }
  button-sm: { padding: "0 16px", height: "44px" }
  icon-button: { rounded: "{rounded.circle}", size: "44px" }
  sync-chip: { textColor: "{colors.on-sky}", rounded: "{rounded.circle}", size: "44px" }
  input: { backgroundColor: "{colors.paper}", textColor: "{colors.ink}", typography: "{typography.body}", rounded: "{rounded.field}", padding: "0 16px", height: "52px" }
  chip-estimate: { backgroundColor: "{colors.sun-wash}", textColor: "{colors.ink}", rounded: "{rounded.pill}", padding: "3px 10px 3px 4px" }
  saved-note: { backgroundColor: "{colors.ink-fixed}", textColor: "{colors.on-sky}", rounded: "{rounded.field}", padding: "7px 14px 7px 9px" }
  horizon-band: { backgroundColor: "{colors.band}", textColor: "{colors.on-sky}" }
  nav-bar: { backgroundColor: "{colors.paper}", height: "68px" }
  nav-item-active: { backgroundColor: "{colors.sun}", textColor: "{colors.ink-fixed}", rounded: "{rounded.circle}", size: "34px" }
  best-window: { backgroundColor: "{colors.sun-wash}", textColor: "{colors.ink}", rounded: "{rounded.panel}", padding: "12px 14px" }
  sheet: { backgroundColor: "{colors.paper}", textColor: "{colors.ink}", rounded: "{rounded.sheet}", padding: "0 20px" }
---

# Design System: Wattpilot

## Overview

**Creative North Star: "The Sun Almanac"**

A charging month is a sky. The world is an Austrian Mandlkalender crossed with an alpine weather report: a Foehn-blue sky closed by an indigo ridge with snow, white almanac paper beneath, solid yellow suns with pale coronas and two-ink pictograms. At night (`html.dark`, stored choice or system preference) the sky turns starry navy and the paper turns navy with it. The sun's height on its dotted arc is the month's Eco share, so a grey month reads low and overcast before a number is read.

Every screen is sky over paper. The sky carries the headline as an almanac sentence and the labelled state notes; the paper is a printed ledger of strong rules, tabular figures and disclosures. The phone is the primary surface; desktop widens the sky band and splits the paper into two columns. Nothing is decoration only: sky tint, sun elevation, clouds, disc sizes and column heights all come from the data.

**Key Characteristics:**
- A sky computed from data over paper ruled like a printed almanac.
- Two data inks: sun yellow for Eco mode (PV surplus), dusk indigo for grid.
- Bricolage Grotesque for headlines and every figure; system-ui for words and controls.
- Circles and pills for everything pressable; the ridge is the only jagged form; one authored motion moment.
- Server-rendered HTML/SVG charts, no chart library.

## Colors

Two inks on almanac paper under a data-tinted sky; yellow always belongs to the sun. Night counterparts (`-night`) apply under `html.dark`; `sun` and `sun-pale` never change.

### Primary
- **Almanac Sun** (`sun`): The Eco share in discs, sky columns, margin bars and PV bars; the sun body; the primary button; the active-nav disc; the focus halo; the single fill accent in each icon.
- **Pale Corona** (`sun-pale`): The 3px ring around every sun mark (sun, legend mark, brand mark, pulse dot) and the moon.
- **Sun Glint** (`sun-glint`): Replaces an icon's yellow accent when the icon sits on yellow (primary button, active nav).
- **Sun Wash** (`sun-wash`): Selected calendar day, best forecast window, estimate chips, notes in the sync sheet, active sort pills.

### Secondary
- **Dusk Indigo** (`dusk`, wash `dusk-wash`): The grid share, negative margins, the temperature line, links, line buttons, Sunday numerals, today's ring, the focus outline. The wash marks hover on line buttons and sky columns, and night hours in the forecast strip.

### Tertiary: the sky and the land
- **Foehn Sky**: `static/sky.js` writes `--sky-a/b/c` (top, middle, horizon) from the Eco share, interpolating in sRGB from `sky-overcast` (0 %) to `sky-foehn` (35 %) to `sky-zenith` (100 %), horizon toward `sky-horizon`. A month without charging gets `sky-empty`. The night set mirrors it in navy from `sky-night`. Full stop tables are in the sidecar.
- **Ridge and band** (`ridge-far`, `band`, snow white / `snow-night`): The horizon band shares the near ridge's colour so ridge and band read as one landform; its secondary text is `band-ink-2`. **Clouds** use `cloud-1` (front) and `cloud-2` (back).

### Neutral
- **Almanac Ink** (`ink`, `ink-2`, `ink-3`): Text, disc rings and chart outlines; explanations and secondary values; hints, weekday initials and axes. `ink-fixed` is the day ink kept in both themes for text on yellow and chips on the sky.
- **Paper** (`paper`, `paper-2`, `well`): Page; hover rows, note blocks and code; empty sky-column wells.
- **Rules** (`rule`; the strong rule is `ink` by day, `rule-strong-night` by night): 1px row dividers; a 2px strong rule heads every block, table, fold and the bottom nav.
- **Danger** (`danger`): Destructive line buttons, invalid fields, the sky alert border. Never data.

### Named Rules
**The Two-Ink Rule.** Data has exactly two inks: sun for the Eco share, dusk indigo for the grid. Pies, sky columns, legends, margin bars and the forecast all use this pair.

**The Sun Means Eco Rule.** Yellow data is the share charged in Eco mode (PV surplus), not measured solar output, and every legend says so.

**The Computed Sky Rule.** Data screens never paint a static sky: `data-sun` (0–1) or `data-empty` drives it. Settings and Info use fixed decorative values (0.72, 0.9) without arc or clouds.

**The Fixed Ink Rule.** Anything on the sky or on yellow uses white or `ink-fixed`, never the theme-switching `ink`.

## Typography

**Display Font:** Bricolage Grotesque, self-hosted variable woff2 in `static/fonts` (weights 200–800, widths 75–100 %, Latin subset, OFL), falling back to Segoe UI Variable Display and system-ui.
**Body Font:** the system-ui stack.

**Character:** A warm, slightly quirky grotesque does the almanac's printing; the platform face does the reading and the pressing.

### Hierarchy
- **Display** (`display`, `display-amount`): The dashboard prints one monthly figure, with decimals at .48em and a **kWh | €** pill beside it. € is selected on open: “Official-rate amount to claim”. kWh reads “Charged this month”. Both distinguish the current month with “so far”. Charts retain the two-line all-time totals.
- **Headline / Month** (`headline`, `month`): Sky titles on Charts, Settings and Info (the empty-month sentence and welcome title share the 800 weight); the month line, where the year drops to weight 420.
- **Title** (`title`, `title-sm`): Block headings (1.8rem on desktop), settings sections, folds, the day-sheet title.
- **Figure** (`figure`): Session kWh, ledger values, day-sheet values, forecast facts, calendar numerals.
- **Body / Label** (`body`, `label`, `label-caps`): Explanations at .9–.95rem in `ink-2`, 62–70ch max; notes, hints, axes; weekday initials M T W T F S S.

### Named Rules
**The Printed Numbers Rule.** Every figure (kWh, €, dates, counts) is Bricolage with tabular numerals; every explanation, label and control is system-ui.

**The Sentence Rule.** A screen's headline is a sentence with the number first and its meaning beside it, never a KPI tile.

## Layout

`.wrap` caps content at 1360px with `gutter` (phone), `gutter-narrow` (≤370px), `gutter-tablet` (≥720px) and `gutter-desktop` (≥1024px), each maxed against `env(safe-area-inset-*)`. The header (64px, 80px on desktop) sits on the sky below `safe-area-inset-top`. The sky closes with the ridge (clamp(64px, 8.4vw, 120px)), the horizon band follows, paper begins below. The bottom nav pads bottom and side insets; scroll padding and paper padding reserve nav height plus inset; the settings save bar sticks above the nav.

The sky reserves the measured header border-box height, including notices and safe-area padding. Observe the border box so iPhone inset changes also update that space.

- **Sky copy** stays left because the sun's arc owns the right (centre at 69–76 % of the width). The monthly readout can wrap the pill below the figure on a narrow phone.
- **Paper rhythm:** `block` between blocks, folds `section` below; dashboard gap 44px, 76px on desktop, where it splits 1.3fr / 1fr: calendar left; sessions, More monthly totals and the forecast right.
- **Calendar:** Monday-first, seven equal columns. Cell height 68 / 84 / 106px and disc diameter 15–42 / 18–58 / 22–74px on phone / tablet / desktop.
- **Breakpoints:** ≤370px tightens gutters and the calendar; ≤719px stacks the monthly ledger into rows with pill sort buttons; ≥720px two-column fields and centred 600px sheets; ≥1024px header navigation, right-hand day drawer, pinned sync card, a 244px settings index rail and two-column Info; 1024–1279px hides nav labels visually.

## Elevation & Depth

The paper is flat; depth belongs to the landscape. The sky stacks gradient, stars, arc, moon, sun, clouds, far ridge, near ridge and snow, then the band. On paper, hierarchy comes from rules: a 2px strong rule heads each block, 1px or dotted rules separate rows. Shadows are reserved for things that float.

### Shadow Vocabulary
- **Lift** (`--lift`): Day sheet and sync popover only, over the `--backdrop` scrim.
- **Stamp** (`box-shadow: 0 3px 0` in `ink-fixed`, dark ochre at night): The primary button; it drops 3px and loses the stamp on press.
- **Float** (`box-shadow: 0 6px 16px -8px rgba(8, 11, 34, .6)`): Saved note and device notice on the sky.
- **Corona** (`box-shadow: 0 0 0 3px` in `sun-pale`): A ring, not elevation, around sun marks.
- **Focus** (2.5px `dusk` outline, 2px offset, 6.5px `sun` ring; white outline on the sky): Every focusable element. Inputs use an inner 2px dusk ring plus 6px sun ring.

### Named Rules
**The Flat Paper Rule.** Nothing on paper casts a drop shadow. Separate with a strong rule, not a card.

## Shapes

Circles are suns and thumb targets: icon buttons, month steps, nav discs, settings pictograms, calendar discs, fold chevrons. Buttons and chips are pills. Rounded rectangles stay soft and secondary: `row` for summary rows and hovers, `field` for inputs and sky chips, `panel` for the best window (notes use 18px), `sheet` for sheet corners. Chart bars round only their tops (`bar`, `tick`). The ridge silhouette is the one jagged form and doubles as the zero line of the margin chart.

Icons are an inline 24px sprite in `templates/app-shell.html`: 1.75px round-capped strokes in `currentColor` with one sun fill accent per glyph (sun core, plug head, key bow, battery cell, road dashes). The brand mark is a yellow sun in a pale corona with an indigo bolt.

## Components

### Buttons
- **Sun** (`button-sun`): yellow pill, 1.5px `ink-fixed` border, stamp shadow; presses down. Night keeps the yellow and borders it in sun.
- **Line** (`button-line`): transparent pill with a 1.5px dusk border, washes on hover, scales .97 on press; the danger variant recolours it. **Sizes:** 44px (`button-sm`), 48px, 54px.
- **Icon button:** 44px circle with a 1.5px rule border; on the sky a 70 % white border. **Disabled:** 42 % opacity, no stamp.

### Chips and status
- **Sync cloud** (`sync-chip`): the only header action. An unoutlined 44px target carries the cloud and its state mark (current, syncing spins, pending, attention, offline). The accessible name and tooltip include status; the sheet explains it. Appearance (device/light/dark) lives in Settings.
- **Saved note** (`saved-note`): "Offline · showing saved data…" on the sky. **Charging state** and **sky alert** are white chips; the alert has a danger border; charging reads "at the last data update" beside a pulsing sun dot. The **estimate chip** (`chip-estimate`) marks optional vehicle settings "New · estimates only".

### Inputs / Fields
- **Style** (`input`): 1px ink border, tabular numerals, € affix for rates; hints in `ink-3` below. **Focus:** dusk border with dusk and sun rings. **Invalid:** danger border and 1px ring on `:user-invalid`.

### Navigation
- **Phone** (`nav-bar`): fixed bottom bar with a strong top rule and four items (Dashboard, Charts, Settings, Info), 25px icon over a .75rem label. Active: a sun disc with corona (`nav-item-active`) scales in behind the icon.
- **≥1024px:** the same element moves into the header, centred, white, with 13 % white pill hovers.
- **Month line:** 44px chevron circles around the month title, with a transparent native `<select>` over the title. Download Excel is a quiet, labelled action beside Charging sessions, not part of month navigation.

### Sky scene (signature)
`static/sky.js` fills each `.sun-layer`: a dotted arc with ticks at 25/50/75/100 % (labelled on desktop); the sun at −4° + share × 92°; a cloud bank fading in as the share falls below 0.3; seeded stars in the dark theme, kept clear of text; and the moon instead of the sun for months with no charging. **The one authored moment:** on first view the sun rises from behind the ridge, and on month change it travels along the arc from the previous month (0.82s) while the sky re-tints (0.78s), both on `--ease` `cubic-bezier(.16, 1, .3, 1)`; the data then grows in.

### Horizon band
`horizon-band` carries only estimates: up to eight battery glyphs filled by fraction ("≈ 2.4 battery fills") and a road glyph ("≈ 1,320 km of range"). Each shows only when its setting is above 0; the assumptions live in Settings, not under each figure. On Charts it holds range, sunniest month and biggest month.

### Almanac calendar and discs
Each charging day is a button holding a two-ink pie from `pie()` in `internal/handlers/almanac.go`: indigo disc, sun wedge clockwise from twelve o'clock, 1.5px ink ring. Diameter interpolates by `sqrt(min(1, kWh / 50))`. Multi-session days show "×n", today gets a dusk ring, the selected day a sun-wash tile. Discs grow in from 20 % (0.52s, 22ms stagger after 140ms). The legend names sun share, grid and "Disc size = kWh".

### Day sheet
Rendered from `<template id="day-N">`. A bottom sheet (max 90vh, slides up 0.44s) on phones, a 460px right drawer on desktop. It opens on a small sky of its own (same tint, sun at the day's elevation, a cloud below 0.3 share, ridge), then icon-led rows (started, ended with +1, duration, energy, sun share, official-rate amount at its rate, max power), labelled estimates, and earlier/later buttons.

### Ledger rows and folds
Sessions are 64px `<details>` rows: pie, date and times, value in the selected unit, chevron. Expand one for both kWh and the official-rate amount. "More monthly totals" and "Weather and PV forecast · estimate" are folds with a strong top rule, 28px icon and 34px dusk chevron circle; each ledger value carries a one-line explanation.

### Charts
Server-rendered HTML/SVG sized by custom properties (`--h`, `--e`, `--v`, `--n`); no chart library. **Sky columns:** one per month in a `well`, height = energy, sun share stacked above grid like sky over land, a sun mark when at least half is sun; the current month hatched, "no charging" months dashed, months before June 2024 dotted; bars rise 0.7s. **Estimated margin:** sun bars on a miniature ridge as zero line, negative months hanging below in dusk, dashed max and half guides. **Month by month:** a sortable table with pie, kWh, official-rate amount, est. margin and an Excel button per row.

### Forecast strip
24 hourly columns: sun PV bars, a dusk temperature line with low/high marks, dusk-wash night hours, a sun-wash best window labelled "Best", day boundaries as inset rules, plus a legend. It is introduced as "An estimate for planning, not a measurement"; saved copies say "Saved forecast, not live weather".

## Do's and Don'ts

### Do:
- **Do** label the money measures distinctly every time: "official-rate amount" (Sachbezug, what to claim), "Purchase cost", "Estimated margin … An estimate".
- **Do** write vehicle estimates as "≈ … est." and hide each one when its setting is 0.
- **Do** label provenance where it appears: saved/offline notes on the sky, "· estimate" on the forecast, "so far" in the current month, "at the last data update" for charging.
- **Do** keep touch targets at 44px or more (buttons 44–54px, inputs 52px, rows 64px) and pad fixed chrome with `env(safe-area-inset-*)`.
- **Do** define every new colour in both `:root` and `html.dark`, and check it on the computed sky and on paper.
- **Do** render charts on the server as HTML/SVG with custom properties and an `aria-label` summary.
- **Do** keep motion inside `prefers-reduced-motion: no-preference`; the reduce block zeroes durations and `sky.js` places the sun without travel.
- **Do** bump `handlers.MarkupVersion` and `MARKUP_VERSION` in `static/local-app.js` together when saved dashboard, chart or forecast markup becomes incompatible.

### Don't:
- **Don't** add KPI cards, make a table the headline of a screen, or add a chart library.
- **Don't** encode any data measure other than the Eco share in yellow, or add a third data hue.
- **Don't** call the sun share solar production or the range estimate "km driven", and don't imply real-time telemetry or charger control.
- **Don't** give paper content drop shadows or card containers; filled panels are for notes and the best-window callout.
- **Don't** add a second authored moment; state transitions stay under 0.45s, and continuous animation is reserved for live status (charging pulse, sync spinner).
- **Don't** paint a static sky on a data screen.
