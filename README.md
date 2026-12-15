# Wattpilot Exporter

A public, local-first PWA for Fronius Wattpilot charging history, Austrian reimbursement rates, charts, weather/PV planning and Excel reports. The existing lightweight Go host does upstream fetching, validation, pricing, aggregation and Excel generation. No app account, Entra sign-in, tenant registry or personal server database is required.

The frontend can be published independently to **Azure Static Web Apps**, with `/api/*` proxied to the existing Go Container App. Opening a page or switching screens then never needs a Go replica to start, including when no service worker is active. The all-in-one Go host remains supported.

## Run locally

```sh
go run ./cmd/server
```

Open `http://localhost:8080`. In **Settings**, paste your Wattpilot export link or just its `e` value (see below). Choose **Save / replace key** to start the first fetch. Do not put keys in application query strings or command lines. No `WATTPILOT_KEY`, Azure storage, or Key Vault is required.

The server reads configuration from its environment; it does not load `.env` files, and `WATTPILOT_SKIP_DOTENV` is no longer needed. For optional telemetry, set `OTEL_EXPORTER_OTLP_ENDPOINT` in the shell before starting the server:

```sh
export OTEL_EXPORTER_OTLP_ENDPOINT="https://your-collector.example"
go run ./cmd/server
```

In PowerShell:

```powershell
$env:OTEL_EXPORTER_OTLP_ENDPOINT = "https://your-collector.example"
go run ./cmd/server
```

Without a collector endpoint, logs go to stdout and trace export is disabled.

### Where to find your export key

1. In the Fronius **Solar.wattpilot** app, open your Wattpilot and choose the charging data export. It opens the **Charging Session Export Portal** in your browser.
2. Copy that page's address, for example `https://data.wattpilot.io/export?e=YOUR_KEY`. The portal's **Direct link for json output** (`https://data.wattpilot.io/api/v1/direct_json?e=YOUR_KEY&…`) works too.
3. Paste the whole link or only the `e` value into **Settings**. The browser keeps only the key; other link parameters such as `from`, `to` or `timezone` are ignored. Links from other hosts are rejected.

Treat the key like a password: anyone with it can read your charging history.

### Live solar split

Choose **Dashboard → Live solar split** and enter the serial number and device password of a cloud-connected Wattpilot V2. Leave **Remember this charger** checked to reconnect automatically whenever you open the panel, including after restarting the app. Uncheck it on a shared device. **Disconnect** stops the stream; **Forget charger** removes the saved sign-in and lets you switch chargers or enter a new password.

After successful sign-in, the app remembers the serial number and a reusable password-derived key in this browser’s IndexedDB, not the password. **Treat this key like a password:** the app does not encrypt it, and anyone using this browser profile can reconnect. It is separate from the export key, never sent to the Go host or included in backups or setup links, and removed when you clear, replace, restore or reconnect the local profile.

Use HTTPS or localhost and a host you trust. No export key, Home Assistant or local gateway is required. This optional view uses the [unofficial Wattpilot WebSocket protocol](https://github.com/tinkerologie/wattpilot-api) and supports V2 password authentication, not Flex. The browser sends the serial number and a fresh challenge response directly to `wss://app.wattpilot.io/app/` only when you use the live view.

The percentage is the charger's session solar energy (`whs`) divided by session energy (`wh`), independent of Eco mode. **Session** shows solar, home battery, grid and other energy in kWh; **Now** shows power in kW where reported. A dash means unavailable, not zero. Firmware and cloud support vary, counters may update separately, and source totals may differ slightly from the meter. Closing the view disconnects and discards the readings. The live view does not collect history, change monthly Eco shares or affect Excel reports.

### Connect another device

On the device with the saved key, open **Settings → Connect another device → Show private QR code**. Scan it with the other device’s camera, or use **Copy private setup link** and send it privately. Use an app address both devices can reach (`localhost` points to each device itself).

The link opens Settings with the key ready to save. Opening it does not replace an existing profile. The key is in the URL fragment, not the HTTP request, and the app removes the fragment from the address bar. The QR code is generated locally, even offline, using the self-hosted [qrcode-generator 2.0.4](https://www.npmjs.com/package/qrcode-generator/v/2.0.4) ([MIT license](static/vendor/qrcode-generator.LICENSE.txt)). Both the code and link grant access to charging history; they are not single-use. The receiving device fetches its own history after you save the key. Use a backup to transfer local settings or saved sessions.

```sh
go test ./...
npm ci
node --test tests/*.test.cjs
go build ./cmd/server
```

For the reproducible browser regression: `npm ci`, start the host with `PORT=18087`, then `npm run test:browser`. It uses a fresh headless Edge profile and synthetic provider interception; no real key or charging-data request. Set `PLAYWRIGHT_CHANNEL=chrome` for an installed Chrome instead. Screenshots are written under `assets/`; set `WATTPILOT_TEST_ASSETS` to capture them elsewhere. On Unix, install the chosen browser separately if needed. CI runs the unit suites; the browser runner is an explicit local check.

`make run`, `make build`, `make test` and the Dockerfile remain supported. `make run-clean` and server sample/cache directories are obsolete: use browser Settings to clear or restore local state. Tests use synthetic data and mocked providers; never use a real export key in tests or screenshots.

### Build the static frontend

```sh
go run ./cmd/static -out dist
npm run test:static-browser
```

Run from the repository root. The output directory must be new or empty so stale build artifacts cannot be published accidentally. `make build-static` is equivalent. The build renders the **same Go templates** as the server and exports only public shells/assets plus `staticwebapp.config.json`; it does not read keys or personal data. Deploy `dist`, not the repository. No Node frontend framework or client-side pricing rewrite is needed.

The static browser regression uses an isolated mobile-sized Edge profile and synthetic saved history with no Go server running. It covers both a blocked service worker (uncached page/navigation requests) and an installed worker, keeps API requests pending during startup, then checks offline navigation and draft preservation. Use `PLAYWRIGHT_CHANNEL=chrome` for an installed Chrome. See [AZD-SETUP.md](AZD-SETUP.md) for the opt-in Azure resources, Standard-plan requirement and origin-preserving cutover.

## Local-first contract

The dashboard opens on the **official-rate amount to claim (€)**. Use the **kWh | €** switch to see energy instead. The headline and session list switch together, even offline; open a session to see both figures. **Download Excel** sits beside **Charging sessions**, including for saved empty months. The cloud in the header opens sync status and actions. Choose device, light or dark appearance in **Settings → Appearance**.

Each month is a **Sun Almanac**. The sun's height and percentage show the share of kWh charged in Eco mode (PV surplus); a cloud crosses the sun icon below 30%. Charging days are discs sized by kWh and split yellow (Eco) and indigo (grid). Tap a disc for details; swipe the sky or use the arrows to change month. The horizon shows **≈ battery fills** and **≈ km of range** (not distance driven), using **Battery capacity** and **Consumption** in Settings (defaults 75 kWh and 19 kWh/100 km; 0 hides the corresponding estimate). **More monthly totals** and **Tomorrow’s sky** start collapsed. Charts show every month as a sky column, the estimated margin per month and a sortable ledger with Excel exports.

The browser stores the export key, structured sessions, settings, last successful upstream check, and calculated dashboard/chart views in **IndexedDB (`wattpilot-local-v1`)**. Saving a new key downloads the full history since June 2024. Afterwards, automatic refresh and the header's **Sync now** fetch only the current calendar month in Europe/Vienna. A validated response replaces that month's sessions, even when empty; earlier sessions and dashboard views stay on the device. **Settings → Sync full history** downloads every month since June 2024 and picks up historical corrections. Public shells and static assets are the only responses in CacheStorage.

The installed app retains its `/` identity and launches from the cached `/offline-shell` without waiting for the server. Saved data renders before the first network request. Refresh, reconnect and foreground checks keep it visible. Invalid responses and storage failures do not replace it or claim a successful save. Freshness uses the last validated upstream fetch and the locally configured interval (30 minutes by default), not connectivity, recalculation, restore time or download time. Imported histories are unverified until fetched again. Weather has a separate local expiry; saved weather is explicitly labeled, not represented as live.

With the all-in-one host, a missing/inactive worker or evicted shell cache still requires the Container App, which is configured to scale to zero. That can delay first use or cause navigation fetch failures while the host is unavailable. Static hosting removes that backend dependency, not ordinary network latency, device startup or browser storage limits. Refresh, recalculation, provider helpers and Excel export still require the API and can incur its cold start; they never block rendering saved views.

| Action | Offline |
|---|---|
| Reopen dashboard, charts, saved months, Info | Yes, after successful shell installation and a saved calculation |
| Edit/save settings; keep drafts across navigation | Yes |
| Backup or restore structured local data/settings | Yes |
| New calculations after settings changes or restore | Needs Go host; previous views remain labeled as using previous settings |
| Wattpilot refresh, Excel export, tariff/address/weather lookup | Needs Go host |

Settings are local-first, not remotely synchronized. Monthly rates override yearly rates, which override public defaults. Zero rates and zero grid fee are supported. Defaults: official EUR/kWh **2024 0.33182; 2025 0.35889; 2026 0.32806; 2027 0.32700**. Source: [BMF](https://www.bmf.gv.at/themen/steuern/arbeitnehmerveranlagung/pendlerfoerderung-das-pendlerpauschale/sachbezug-kraftfahrzeug.html), [2027 ruling](https://findok.bmf.gv.at/findok/volltext?dokumentId=a7569128-308f-4383-bba7-06eaaef412f5). Purchase defaults are independent: 2024 0.2824, 2025/2026 0.25, with the historical 2025 fallback for unknown years. Eco 100% sessions retain full official-rate margin; other sessions subtract purchase price; each nonempty month subtracts the grid fee.

## Privacy, device trust and backup

**Remembering a key is not encryption or a secret vault.** Same-origin scripts, browser extensions with access, and people using this browser profile may read it and charging data. Use a trusted profile, HTTPS in production and a host whose code you trust. Keys transit through Go to Wattpilot. Charging data and settings transit through Go for calculation/export. Addresses/coordinates transit through Go to the fixed geocoding/weather providers when those features are used. The application does not retain those values between requests. The upstream providers and hosting infrastructure remain part of the trust boundary.

There is **no cross-device sync or server-side recovery**. Browsers can evict storage, and background refresh while the app is closed is not guaranteed. Download a JSON backup regularly in Settings. It contains personal charging data and settings but **never the key or saved HTML**; store it privately. Restore replaces local state, clears the key and regenerates views online using Go. You can export restored history without a key. To resume syncing, enter that profile's own Wattpilot key and confirm **Reconnect restored profile**. Its saved settings, history and rebuilt views stay available during refresh and survive a failed refresh; a successful automatic fetch replaces only the current month. Before that first successful fetch, an incorrect reconnect key can also be corrected without losing the profile. The backup has no credential with which to verify account ownership, so you explicitly confirm that the key belongs to the restored profile. For a different account, clear local data first.

New backups of calculated views include the list of saved months, so a saved empty month remains distinct from one never downloaded. Version 1 backups still restore with their original full-history coverage.

Replacing an established account's key or clearing local data rotates the scope and clears its settings, history and views, including in other open tabs. Only a restored profile awaiting its first successful fetch can use the explicit reconnect path; that also rotates the scope, but preserves the restored profile. Transactional revision checks prevent an earlier refresh/export/settings operation from restoring the old scope. BroadcastChannel updates active tabs; focus/visibility checks also reread durable state. Unrelated browser storage, the theme preference and the separate legacy snapshot database are not erased.

## Stateless API and host bounds

All personal operations on the Go host use same-origin JSON **POST** requests with `X-Wattpilot-Request: 1`; no keys in GET links, request logs, span attributes or returned error details. `/api/fetch` accepts a key (or a `data.wattpilot.io` export link, from which only `e` is used) and settings. Monthly requests include the current `month` and previously saved chart totals, not historical sessions or markup. Omitting `month` requests full history and remains compatible with older installed clients. `/api/calculate` and `/api/export` accept saved structured data and settings, so they do not refetch upstream. `/api/forecast`, `/api/geocode` and `/api/tariff` use fixed providers only. Requests/responses are `no-store`; redirects from credential-bearing requests are rejected. The host never accepts a client-selected upstream URL.

When a trusted same-origin API proxy changes the backend `Host`, set **`WATTPILOT_PUBLIC_ORIGIN`** to the exact public HTTPS origin (no trailing slash). With it configured, requests carrying an `Origin` must match that value, not the backend hostname. Forwarded host headers are never trusted to authorize an origin. Direct local Go hosting needs no setting.

Limits per process: 8 MiB request/upstream charging payload, 10,000 sessions, 32 columns, 200 rates per price map, 600 monthly views, 4 concurrent API requests, aggregate token bucket 120 requests/minute (burst 16), upstream bucket 30/minute (burst 4). Helpers have bounded responses and 6-second timeouts; charging fetch has a 10-second timeout; API context is 25 seconds. Rate limits are intentionally global and **do not trust forwarding headers**. A busy deployment may reject legitimate simultaneous requests with 429; browser retries are bounded, not a tight loop. For larger public traffic, use a properly configured trusted edge rate limiter/WAF; these application limits are not DDoS protection.

If refresh fails, the cloud menu distinguishes host access errors (such as HTTP 403) from Wattpilot timeouts, denied export access and invalid provider data. The next eligible automatic check retries the current month without clearing local history. For hosts still using cookie-based sign-in, API POSTs include a same-origin referrer containing only the origin root, never the active page path or query. External navigation retains the no-referrer policy.

Only fixed-name API spans and sanitized provider errors are recorded. Do not enable body/header capture in an APM agent, reverse proxy, crash dump or external tracing integration. Optional `OTEL_EXPORTER_OTLP_ENDPOINT`/OTel environment configuration is retained; no private request URL instrumentation is installed.

## Upgrade and deployment

See [AZD-SETUP.md](AZD-SETUP.md) for Azure setup and the safe legacy rollout order. Do not disable existing authentication until the stateless image is active and old routes are retired.

Shell/assets are generation **12**. An update waits for old app tabs to close so unsaved forms are not discarded. When the update notification appears, you can instead save settings in all tabs and choose **Apply update**. This activates the waiting version and reloads only the tab where you clicked; other tabs keep their drafts and use the new version on their next reload. Only owned obsolete shell caches are removed. Saved months drawn by an earlier shell keep their data and are redrawn once through `/api/calculate` when the app is next online; this does not count as a fresh Wattpilot check. Deploy the Go API before a separately published static frontend so it returns the matching monthly markup. Legacy `wattpilot-offline-v1` snapshots have identity-derived ownership that cannot be matched safely to an export key: they are preserved separately but never displayed or auto-imported. Export required history from the old authenticated installation before upgrading; new backups are portable structured data.

Headlines use the self-hosted [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) font (`static/fonts`, SIL Open Font License 1.1, see `static/fonts/OFL.txt`); no third-party font requests are made.
