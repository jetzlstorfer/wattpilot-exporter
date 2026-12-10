# Copilot instructions

## Build and validate

From the repository root: `go run ./cmd/server`, `go build ./cmd/server`, `go test ./...`, `node --test tests/*.test.cjs`. No server-side Wattpilot key is needed. Use synthetic fixtures, never a real stored key, for tests/screenshots. `make run/build/test/lint` and Docker remain supported.

## Architecture and invariants

- Public identity-free Go `net/http` / `html/template` shells; no app accounts or Entra auth.
- Personal data is browser-owned in IndexedDB `wattpilot-local-v1`: export key, structured sessions, settings, freshness and calculated views. Local key storage is not encryption.
- `internal/handlers/api.go` implements bounded same-origin POST fetch/calculate/export/helpers. All personal input is explicit and request-scoped. Never add a global/per-key personal cache or server persistence.
- `internal/settings` provides fresh default maps and request-local price methods. Monthly overrides precede yearly overrides and defaults; zero is valid. Official rates must stay aligned in defaults, Info and README.
- `internal/wattpilot` fetches only the fixed provider, validates data and calculates prices. Dates use `02.01.2006 15:04:05`, month keys use `2006-01`, history starts June 2024. Never log upstream URLs, raw provider errors or bodies.
- `static/offline-storage.js` serializes compare-and-write operations in IndexedDB. Scope and revision checks must guard every async commit. Key changes/clear rotate scope across tabs. Backups exclude keys and markup.
- Restored profiles can explicitly reconnect (or correct a failed reconnect key) without losing history/settings until their first validated fetch is committed. Reconnect still rotates scope; established-account replacement still clears the old profile.
- `static/local-app.js` owns sync independently of navigation. Render saved data first. Only successful validated fetch + committed storage establishes freshness; calculation/restore does not. Failures preserve previous data.
- All screens use `templates/app-shell.html`; `static/navigation.js` swaps `main[data-page]`. Preserve settings drafts across background sync and navigation, discard them on scope replacement. Page controllers dispose listeners/charts on abort.
- Shared Go templates render online and saved offline views. CacheStorage is for public shells/assets only, never POST responses or private HTML. Asset namespace/cache generation is `app-v12`/`wattpilot-shell-v12`; incompatible upgrades must version both. Saved markup carries `markupVersion` (`handlers.MarkupVersion` = `MARKUP_VERSION` in `local-app.js`); bump both when saved dashboard/chart/forecast markup becomes incompatible, so clients redraw it once via `/api/calculate`. Leave unrelated storage and unassignable legacy snapshots untouched.
- The UI is the Sun Almanac (`static/almanac.css`, `static/sky.js`, inline sprite in `templates/app-shell.html`; see DESIGN.md). Charts and the forecast strip are server-rendered HTML/SVG, no chart library. Battery fills and km of range are labelled estimates from optional settings.
- Keep mobile touch targets, safe areas, light/dark themes and bottom navigation intact.
- Tests live alongside Go code in the same package and under `tests/*.test.cjs`; prefer table-driven cases.

## Deployment and PRs

Infrastructure is a lightweight public Container App, environment and logging. No Wattpilot Key Vault secret, personal Blob storage or daily sync job. No auth/sync postdeploy hooks. Follow the staged legacy migration in AZD-SETUP.md; never disable auth before old shared-data routes are retired. Do not deploy as part of implementation unless explicitly authorized.

Every PR with visual changes needs synthetic-data screenshots under `assets/`, embedded in its description.
