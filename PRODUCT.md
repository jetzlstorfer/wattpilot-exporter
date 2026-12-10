# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Wattpilot owners reviewing their charging history. The primary user performs all
everyday tasks on mobile and mainly uses desktop to download Excel reports.

## Product Purpose

Make charging patterns, energy, and costs understandable at a glance. Support
monthly employer reimbursement and planning charging around weather and estimated
PV production.

## Positioning

A local-first, account-free PWA for Fronius Wattpilot history, Austrian
reimbursement calculations, and Excel export. The browser owns personal data;
the Go host performs request-scoped fetching, calculations, and export.

## Operating Context

Mobile is the primary product surface, not a reduced desktop dashboard.
Desktop's primary job is selecting a month and getting its Excel report.

## Capabilities and Constraints

- Preserve monthly history, session details, charts, settings, forecast helpers,
  backups, restoration, and Excel export.
- Keep saved information visible offline. Clearly distinguish saved data,
  validated freshness, and estimated weather/PV information.
- Do not imply real-time charger telemetry or automatic charging control.
- Official reimbursement, purchase cost, and calculated margin are different
  measures and must be labeled distinctly.
- Preserve light/dark themes, accessible touch targets, safe areas, and mobile
  navigation.
- Use synthetic data for design demonstrations; never use a real export key.
- Design exploration is not approval to implement a replacement UI.

## Brand Commitments

Keep the Wattpilot product name. No replacement palette or visual system has
been approved.

## Evidence on Hand

README.md describes the product and privacy model. templates/dashboard.html,
templates/charts.html, templates/settings.html and templates/app-shell.html describe
existing surfaces. static/almanac.css and static/sky.js contain the visual system.

## Product Principles

- Put interpretable data ahead of decorative dashboard cards.
- Optimize daily use for the phone and report retrieval for desktop.
- Make data provenance and freshness legible without obscuring the data.
- Preserve product behavior while exploring materially different layouts.
