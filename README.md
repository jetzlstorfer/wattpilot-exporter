[![Build and Deploy with AZD](https://github.com/jetzlstorfer/wattpilot-exporter/actions/workflows/deploy-container-app.yml/badge.svg)](https://github.com/jetzlstorfer/wattpilot-exporter/actions/workflows/deploy-container-app.yml)

# Wattpilot Data Exporter ⚡

A lightweight Go web application that fetches EV charging session data from [Fronius Wattpilot](https://www.fronius.com/en/solar-energy/installers-partners/products-solutions/e-mobility/wattpilot) and calculates monthly charging costs based on the official Austrian government electricity rates ([BMF Sachbezug](https://www.bmf.gv.at/themen/steuern/arbeitnehmerveranlagung/pendlerfoerderung-das-pendlerpauschale/sachbezug-kraftfahrzeug.html)).


## Features

- **Monthly dashboard** — view charging sessions, total energy (kWh), cost (€), and margin for any month
- **Charge to Company** — prominent display of the amount to invoice your employer (official Sachbezug rate × energy)
- **Historical charts** — visualize energy consumption and costs over time (data since June 2024)
- **Excel export** — download a per-month `.xlsx` billing report with detailed session data, cost summary, and charge-to-company amount
- **Weather + PV forecast** — dashboard charging outlook with next 24h weather, estimated PV production, and a recommended charging window
- **Configurable settings** — in-app settings page to manage car model, official rates, purchase prices (per month), network fees, and forecast location/PV parameters — persisted in Azure Blob Storage
- **Address geocoding** — configure forecast location via street address or direct latitude/longitude; street addresses are geocoded automatically
- **SteirerStrom Flex price fetch** — one-click fetch of the current electricity price from [tarife.at](https://www.tarife.at/energie/anbieter/energie-steiermark/steirerstrom-flex-391)
- **Public introduction, private dashboard** — signed-out home visits open Info; sign-in returns to the dashboard, where Azure Easy Auth restricts charging data and settings to your Azure AD tenant
- **Custom domain support** — CNAME + managed TLS certificate configured in Bicep
- **Live charging indicator** — dashboard status banner on the current month view that appears when charging seems active based on recent session updates
- **Installable offline dashboard** — the PWA shows the last locally saved month while offline or while the scale-to-zero web app starts, then syncs when connected
- **Fresh charging data** — cached snapshots render immediately while stale data refreshes in the background; saved data remains available if refresh fails
- **Data caching and backup fallback** — local filesystem or Azure Blob Storage provides persistence; monthly backups are stored as `data/*_backup.json`; use `/refresh` to force a refresh
- **Daily Azure sync** — a scheduled Container Apps Job refreshes the shared Blob snapshot every day at 04:00 UTC
- **OpenTelemetry observability** — automatic HTTP request traces, app-level spans, and structured logs
- **Docker support** — multi-stage Docker build for minimal container images

Screenshots use synthetic preview data.

![Dashboard Screenshot](./assets/mobile-nav-desktop.png)
![Mobile Settings Screenshot](./assets/mobile-nav-settings.png)


## Prerequisites

- **Go 1.27+** (or Docker)
- A **Wattpilot API key** (`WATTPILOT_KEY`)

## Configuration

| Variable | Required | Description |
|---|---|---|
| `WATTPILOT_KEY` | Yes | Your Wattpilot data export key |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | No | OTLP/HTTP collector endpoint (for example `http://localhost:4318`) |
| `AZURE_STORAGE_ACCOUNT_NAME` | No | Enables Azure Blob Storage backend when set |
| `AZURE_STORAGE_CONTAINER_NAME` | No | Blob container name (defaults to `wattpilot-data`) |
| `WATTPILOT_DATA_DIR` | No | Charging data and forecast cache directory (defaults to `data`; settings remain in `data/config.json`) |

You can find the key on your Wattpilot export page — it is the `e=` query parameter in the URL:

```
https://data.wattpilot.io/export?e=THIS_IS_YOUR_KEY
```

Create a `.env` file in the repository root (see `.env.example`):

```bash
# .env
WATTPILOT_KEY=your_key_here
# Optional: send traces/logs to an OpenTelemetry collector
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

## Observability (OpenTelemetry)

The app includes built-in **OpenTelemetry tracing and logging**:

- All incoming HTTP requests are instrumented automatically (method, route, status code, duration, propagation headers).
- Core business operations (data fetch, monthly calculations, refresh flow) emit spans.
- `slog` is bridged to OpenTelemetry so structured logs are emitted through the OTel log pipeline.

Exporter behavior:

- If `OTEL_EXPORTER_OTLP_ENDPOINT` is set, traces and logs are sent via **OTLP/HTTP** to your collector.
- If it is not set, structured logs are written to stdout; trace sampling and export are disabled.

## Caching and refresh behavior

Blob Storage (or the local filesystem) remains the durable source of cached data. Each
server process lazily loads a validated charging snapshot and indexes its sessions by
month. Charts load the full dataset once, rather than downloading and parsing it for
each month. Subsequent dashboard, chart, and Excel requests reuse the snapshot without
storage reads. Prices and network fees are still calculated from current settings,
so saving settings takes effect without refreshing charging data.

- **Freshness:** the Settings page controls the charging data TTL (default 30 minutes)
  and forecast TTL (default 120 minutes). These control when requests trigger refreshes;
  they are not background polling schedules.
- **Charging refresh:** requests serve a valid local or Blob snapshot immediately. If it
  has passed the configured TTL, one shared background refresh starts; dashboard reads
  don't wait for Wattpilot. If the main snapshot is missing or invalid, monthly backups
  are tried, and a live fetch is required only when no usable snapshot exists. If
  refreshing fails, the app keeps serving saved data and shows a warning. A daily
  Container Apps Job also refreshes the shared Blob snapshot at 04:00 UTC. Open app
  sessions check Blob modification time at most every 30 seconds so they can pick up
  snapshots written by the job or another process. The dashboard checks
  `/offline-snapshot` every 30 seconds while visible (every second during an upstream
  refresh), updates in place, and saves the selected month without reloading the page.
  Charts use `/data-status` on the same intervals and replace only their screen content when newer data arrives.
  Settings and Info use it for their cloud menus without reloading or discarding form edits.
  UI scripts and styles use the `/static/app-v7/` namespace so an older installed
  service worker cannot supply incompatible cached assets during an app upgrade.
  Returning to a tab checks immediately. These checks also trigger
  TTL-based refreshes for pages left open; they do not force a fetch before the TTL.
  Refresh failures are shown on the page while saved data stays visible and checks
  continue. Automatic checks require JavaScript;
  without it, reload the page to see updates.
- **Cold cache:** a new process reads persisted charging data first; missing or corrupt
  main data falls back to validated monthly backups. It waits for Wattpilot only when
  no usable snapshot exists. Forecasts retain
  a cached-first policy, with separate persisted files for each coordinate pair so location changes
  cannot reuse another location's forecast. If no forecast is cached yet, the dashboard
  displays without it while the first forecast fetch runs in the background.
- **Mobile-first navigation:** a shared header and fixed bottom bar keep Dashboard,
  Charts, Settings, and Info one tap away. The cloud button opens a Splitty-style
  sync menu with connection status, the data timestamp, **Sync now**, **Clear offline
  copy**, and sync settings. The menu supports Escape and outside-tap dismissal;
  the layout includes safe-area padding and touch-sized controls.
- **Offline app:** online and offline views use the same `templates/template.html`,
  styles, charts, and theme preference. The identity-free `/offline-shell` contains
  no charging or account data; only that shell and its static assets enter CacheStorage.
  After the first successful online visit, IndexedDB keeps account-scoped dashboard
  snapshots, including escaped template content and the saved forecast, by month.
  Opening the installed app can show a saved month while the Container App starts; it
  then syncs the selected month in the background. Only months previously opened on
  that device are available offline. Older saved snapshots remain readable, with
  unknown freshness until checked online. Full charts, settings, and downloads need
  a connection; the dashboard's own charts remain available offline. The offline copy is cleared when signing out via
  Easy Auth or with **Clear offline copy**; use that on shared devices. Clearing pauses
  dashboard saving on that page until **Sync now** is selected or the dashboard is opened again.
  The installed app starts at the cached `/offline-shell`, retaining its original app
  identity (`/`). Opening it does not wait for a dashboard request or a fallback
  timer. A saved month stays visible while the server checks the default month;
  choosing a different month cancels that check. First use still needs a connection
  to download data. If the startup sync requires sign-in, the browser opens the
  protected dashboard without an offline fallback. Until a device picks up
  the new launch URL, `/dashboard` still uses its network-first fallback; older `/`
  launches still wait for the live home redirect when online.
- **Page navigation:** like Splitty's state-driven tabs, the app keeps one document,
  header, bottom navigation, theme, and cloud menu alive. Same-origin app links fetch
  the existing Go-rendered page and replace only its main content once it is ready,
  without a document reload, blank loading screen, or cross-document transition API.
  Page-specific requests, listeners, timers, and charts are disposed when leaving a
  screen. Back/Forward, month links, settings saves, and saved offline months work
  within the same shell. Failed navigation keeps the current screen and reports the
  error. Downloads, sign-in, external links, modified clicks, and JavaScript-disabled
  browsers retain normal navigation. Private page responses never enter CacheStorage.
- **Sync indicators:** the cloud icons in `static/sync-icons.svg` are copied from
  Splitty's `src/SyncIcon.tsx`. A check means **Up to date**: the server has been
  checked and the snapshot is still inside the configured charging-data TTL.
  The cloud control keeps a fixed width across pages. **Checking** is a neutral
  initial state; background freshness checks retain the last verified status
  rather than flashing a warning or spinner. Unchanged dashboard snapshots keep
  the existing content and charts, and the charts page does not replay entrance animations.
  Rotating arrows mean **Syncing**, including an upstream refresh still in progress.
  **Outdated** means the snapshot has expired or the server is using fallback data;
  **Needs sync** means data is missing, its age is unknown, or freshness cannot be
  confirmed. Connection state and the data-update timestamp are shown separately.
  Offline never claims a fresh connection, and a successful download of old data
  never claims that the data is up to date. Motion respects reduced-motion preferences.
- **Failure safety:** failed fetches, invalid payloads, and failed main-cache writes
  preserve the previous in-memory and persisted snapshot. Automatic retries back off
  for one minute after failure. Errors are logged; stale data remains available.
  `/refresh` waits for a charging refresh, joins an in-flight refresh if present, and
  bypasses failure backoff. A successful refresh updates storage and the in-memory
  snapshot; monthly backups remain best-effort. **Sync now** uses `POST /refresh`
  in the background (204 on success, 502 on failure), then downloads the selected
  month's snapshot. The existing `GET /refresh` navigation flow remains available.
- **Lifetime:** shared storage reads and charging refreshes have a 30-second overall
  deadline, with a five-second Wattpilot API timeout. Forecast cache operations have a
  15-second deadline and a six-second API timeout. A cancelled browser request does not
  cancel shared work, but server shutdown does.

Run cache/handler regressions with `go test -race ./...`. The browser freshness
script and service worker have dependency-free tests: `node --test tests/*.test.cjs`
(Node.js 18+; Node is not needed to run the application).

Dashboard, charts, and Excel responses expose the rendered charging snapshot's
timestamp in `X-Wattpilot-Data-Updated-At` when available. The
`X-Wattpilot-Refresh-Status` header reports `idle`, `refreshing`, or `failed`; upstream
error details are not included in response headers.
Data responses and freshness checks use `Cache-Control: no-store` so browser/proxy
caching cannot bypass the server's age check. Page timestamps identify the snapshot
actually rendered, even if a background refresh finishes during rendering.

The application cache remains process-local; it checks for newer persisted charging
snapshots during freshness checks, while settings and forecast caches are still
process-local. Keep the web app at one replica until multi-replica settings/cache
coordination is added. The scheduled job updates Azure Blob but cannot wake a closed
browser; it also does not keep the web app warm or remove Azure's scale-to-zero startup
time. The PWA shell is what lets a previously installed app show the device's last
saved dashboard while that happens. Daily sync is a freshness baseline, not a
guarantee that Wattpilot data is never more than a day old: TTL-based on-demand refresh
continues when the web app is available. Coordinate-specific forecast files replace
the old unkeyed `forecast/open-meteo.json` cache; the first request for a location
fetches a new forecast in the background.

Deploying the daily sync requires `azd provision` followed by `azd deploy`, including
for existing environments. The `azure.yaml` post-deploy hook keeps the job on the
same immutable image as the web app; CI does not provision the new resources.
See [AZD-SETUP.md](AZD-SETUP.md) for rollout and manual job-execution commands.

Example local collector setup:

```bash
# .env
WATTPILOT_KEY=your_key_here
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```


## Getting Started

### Run locally

```bash
go run ./cmd/server
```

Or use the Makefile:

```bash
make run        # uses cached data when available
make run-clean  # deletes cached data/data.json before starting
```

The application starts on **http://localhost:8080**.

### Run with Docker

```bash
make docker-build
make docker-run
```

> Make sure a `.env` file with your `WATTPILOT_KEY` exists in the repository root — it is passed to the container via `--env-file`.

### Deploy to Azure

This project is configured for deployment to **Azure Container Apps** using the **Azure Developer CLI (azd)**.

`WATTPILOT_KEY` is stored in **Azure Key Vault** and consumed by the Container App via a Key Vault secret reference using a **user-assigned managed identity**. The application writes cached data and backups to Azure Blob Storage using a **system-assigned managed identity**.

**Prerequisites:**
- [Azure Developer CLI (`azd`)](https://learn.microsoft.com/en-us/azure/developer/azure-developer-cli/)
- [Azure CLI (`az`)](https://learn.microsoft.com/en-us/cli/azure/)
- An Azure subscription
- Docker Hub account with push credentials

**Quick start:**

```bash
# Login to Azure
azd auth login

# Initialize environment (from repo root)
azd init -e wattpilot-prod

# Configure core settings
azd env set AZURE_LOCATION swedencentral
azd env set WATTPILOT_KEY <your-wattpilot-api-key>
azd env set DOCKER_USERNAME <your-dockerhub-username>
azd env set DOCKER_PASSWORD <your-dockerhub-pat>

# Provision infrastructure
azd provision

# Deploy application
azd deploy
```

`azd deploy` automatically builds, tags, and pushes the container image; no manual `CONTAINER_IMAGE` value is required.

See [AZD-SETUP.md](AZD-SETUP.md) for detailed Azure deployment instructions.

### CI/CD (GitHub Actions)

The repository includes a GitHub Actions workflow (`.github/workflows/deploy-container-app.yml`) that automatically deploys to Azure Container Apps on every push to `main`.

**What it does:**
- **On pull requests:** builds the Docker image without pushing (validation only)
- **On push to `main`:** authenticates to Azure via OIDC, logs into Docker Hub, and runs `azd deploy`

**Required repository secrets:**

| Secret | Description |
|---|---|
| `WATTPILOT_AZURE_CLIENT_ID` | Azure AD app registration client ID (with OIDC federation) |
| `WATTPILOT_AZURE_SUBSCRIPTION_ID` | Azure subscription ID |
| `WATTPILOT_AZURE_TENANT_ID` | Azure AD tenant ID |
| `WATTPILOT_REGISTRY_USERNAME` | Docker Hub username |
| `WATTPILOT_REGISTRY_PASSWORD` | Docker Hub access token |

**Azure OIDC setup:**

The workflow uses [workload identity federation](https://learn.microsoft.com/entra/workload-id/workload-identity-federation) (no stored client secrets). The Azure AD app registration must have a federated credential with:
- **Issuer:** `https://token.actions.githubusercontent.com`
- **Subject:** `repo:jetzlstorfer/wattpilot-exporter:ref:refs/heads/main`
- **Audience:** `api://AzureADTokenExchange`

### ⚠️ Customization Required

Before deploying, you **must** update the following for your own environment:

#### 1. Docker image (`azure.yaml`)

Change the image name to your own Docker Hub account:

```yaml
docker:
  image: YOUR_DOCKERHUB_USERNAME/wattpilot-export  # ← change this
```

#### 2. Entra ID Authentication (optional)

To enable login restricted to your Azure AD tenant:

```bash
# Create an App Registration in Entra ID
az ad app create \
  --display-name "Wattpilot Dashboard" \
  --sign-in-audience "AzureADMyOrg" \
  --web-redirect-uris \
    "https://YOUR_APP_URL/.auth/login/aad/callback"

# Enable ID token issuance (required!)
az ad app update --id <appId> --enable-id-token-issuance true

# Create a client secret
az ad app credential reset --id <appId> --display-name "wattpilot-auth"

# Set the azd environment variables
azd env set ENTRA_CLIENT_ID <appId>
azd env set ENTRA_CLIENT_SECRET <password-from-above>

# Re-provision to enable Easy Auth
azd provision
```

> **Without** `ENTRA_CLIENT_ID` and `ENTRA_CLIENT_SECRET`, the app deploys without authentication (publicly accessible).
> Entra ID / Easy Auth is configured in the Azure infrastructure. Enabling authentication or changing provider credentials requires `azd provision`. Normal `azd deploy` runs also apply the public home and Info exclusions to an already-enabled Easy Auth configuration.

After deployment, `/`, `/info`, `/static/*`, `/favicon.svg`, and `/favicon.ico`
are accessible without signing in. Home only redirects: anonymous visitors go to
`/info`, while signed-in visitors go to `/dashboard` with their existing query
parameters (including bookmarked months). The Info page's **Sign in** action opens
Entra authentication and returns to `/dashboard`.

Home never renders charging data. When Easy Auth is enabled, `/dashboard`, charts,
settings, downloads, offline snapshots, and sync endpoints still require
authentication. Anonymous Info visits show a sign-in link
and theme control, without fetching private data, opening offline storage, or
registering a service worker. Signed-in visitors retain the usual cloud menu.
Neither the home redirect nor the Info response is cached because they depend on
sign-in state. Local deployments without Easy Auth can open `/dashboard` directly
or select **Dashboard** in the bottom navigation; the Entra sign-in endpoint is
provided by Azure, not the local server.

The post-deploy hook uses the azd environment's `AZURE_SUBSCRIPTION_ID`, preserves
existing authentication settings and other public-path exclusions, and fails if
the policy cannot be read or updated. It waits for the new single active revision
to be ready before adding the exact `/` exclusion (not `/*`). Bicep deliberately
keeps home protected during provisioning because an older image may still be
running; `azd deploy` then opens it safely. The hook does not enable authentication
on deployments where Easy Auth is absent or disabled.

Before rolling back to an image that predates the public home router, remove the
exact `/` exclusion from Easy Auth: those older images render charging data at
home. Re-provisioning also restores the conservative policy; redeploy afterward
to re-enable the public entry point.

#### 3. Custom Domain (optional)

To use a custom domain with a managed TLS certificate:

```bash
# 1. Create a CNAME record pointing your domain to the Container App FQDN
#    e.g. wattpilot.yourdomain.com → wattpilot.xxx.azurecontainerapps.io

# 2. Add and bind the hostname (first time only)
az containerapp hostname add --name wattpilot --resource-group rg-wattpilot-prod --hostname wattpilot.yourdomain.com
az containerapp hostname bind --name wattpilot --resource-group rg-wattpilot-prod --hostname wattpilot.yourdomain.com --environment <env-name> --validation-method CNAME

# 3. Persist in Bicep so it survives future azd provision runs
azd env set CUSTOM_DOMAIN_NAME wattpilot.yourdomain.com
azd env set MANAGED_CERTIFICATE_ID <certificate-resource-id-from-bind-output>
azd provision
```

#### 4. Settings (in-app)

After deployment, visit `/settings` to configure:
- **Car model** — name shown in Excel reports
- **Official rates** — Austrian Sachbezug rates per year/month
- **Purchase prices** — your actual electricity cost per kWh (use "Fetch SteirerStrom Flex" or enter manually)
- **Network fee** — monthly flat grid fee (default €4.20)
- **Forecast location** — either a street address (auto-geocoded) or direct latitude/longitude
- **PV forecast inputs** — PV system size (kWp), performance factor, and forecast refresh interval

Address geocoding details:
- Street addresses are resolved with Open-Meteo geocoding first.
- If Open-Meteo cannot resolve a street-level address, the app automatically falls back to OpenStreetMap Nominatim.

## Routes

| Route | Description |
|---|---|
| `/` | Monthly dashboard (use `?date=YYYY-MM` to navigate) |
| `/charts` | Historical charts across all months |
| `/download` | Download monthly Excel report (`?date=YYYY-MM`) |
| `/settings` | Configure pricing, car model, network fee, and forecast settings |
| `/settings/fetch-price` | API: fetch current SteirerStrom Flex price from tarife.at |
| `/info` | Info page |
| `/refresh` | Force re-fetch of data from the Wattpilot API |

## Official Electricity Rates

Charging costs are calculated using the yearly rates published by the Austrian Federal Ministry of Finance. Default values (configurable via `/settings`):

| Year | Official Rate (€/kWh) | Purchase Price (€/kWh) |
|---|---|---|
| 2024 | 0.33182 | 0.2824 |
| 2025 | 0.35889 | 0.25 |
| 2026 | 0.32806 | configurable per month |
| 2027 | 0.32700 | configurable per month |

The [BMF notice for 2027](https://findok.bmf.gv.at/findok/volltext?dokumentId=a7569128-308f-4383-bba7-06eaaef412f5)
sets the reimbursement rate at **32.700 cents/kWh (€0.32700/kWh)** from January 1 through December 31, 2027.
New official yearly defaults are added when loading existing settings without replacing custom yearly or monthly prices.
Purchase prices remain user-configurable; the BMF rate does not set the electricity purchase price.

## Azure Infrastructure

The Bicep infrastructure provisions the following resources:

| Resource | Purpose | Bicep Module |
|---|---|---|
| Resource Group | Groups all resources | `infra/main.bicep` |
| Log Analytics Workspace | Container app logs | `infra/modules/log-analytics.bicep` |
| Azure Key Vault | Stores `WATTPILOT_KEY` securely | `infra/modules/key-vault.bicep` |
| Container Apps Environment | Managed hosting | `infra/modules/container-apps-env.bicep` |
| Container App | Runs the Go application | `infra/modules/container-app.bicep` |
| Storage Account | Persists charging data, monthly backups, forecasts, and settings | `infra/modules/storage-account.bicep` |
| Legacy settings storage account | Provisioned separately; the current application uses the main data store for settings | `infra/modules/blob-storage.bicep` |
| RBAC Assignments | Managed identity access to Key Vault + Storage | `infra/modules/key-vault-access.bicep`, `infra/modules/blob-storage-access.bicep` |
| Easy Auth (optional) | Entra ID login | `infra/modules/container-app.bicep` (authConfigs) |

Container Apps is configured for **0.5 vCPU / 1 GiB**, with **0–1 replicas**.
Compute scales to zero when idle; actual cost depends on running time, allocated
resources, logging, and subscription-wide free allowances. Do not treat this as a
fixed monthly hosting fee. One read-only production assessment for September
21–October 21, 2026 reported approximately **€1.30 pretax** for the resource group;
this is a historical observation, not a forecast or price guarantee.

## Tech Stack

- [Go](https://go.dev/) — HTTP server & business logic
- [Chart.js](https://www.chartjs.org/) — client-side charting
- [Tailwind CSS](https://tailwindcss.com/) — styling
- [excelize](https://github.com/qax-os/excelize) — Excel file generation
- [godotenv](https://github.com/joho/godotenv) — `.env` file loading
- [OpenTelemetry](https://opentelemetry.io/) — distributed traces and structured logs
- [Azure SDK for Go](https://github.com/Azure/azure-sdk-for-go) — Blob Storage & managed identity

## Project Structure

```
wattpilot-exporter/
├── cmd/server/
│   ├── main.go              # HTTP server, routes, graceful shutdown
│   └── telemetry.go         # OpenTelemetry initialization
├── internal/
│   ├── handlers/
│   │   ├── dashboard.go     # GET / — monthly dashboard
│   │   ├── dashboard_test.go
│   │   ├── charts.go        # GET /charts — historical charts
│   │   ├── download.go      # GET /download — Excel export
│   │   └── settings.go      # GET/POST /settings — configuration page
│   ├── forecast/
│   │   ├── forecast.go       # Weather/PV forecast service + caching + recommendation logic
│   │   └── forecast_test.go
│   ├── settings/
│   │   ├── settings.go       # Settings model, geocoding, Azure Blob Storage, price fetch
│   │   └── settings_test.go
│   ├── storage/
│   │   └── storage.go        # Shared storage abstraction (local + Azure Blob)
│   ├── snapshot/
│   │   └── snapshot.go       # Shared snapshot loading, refresh deduplication, and backoff
│   └── wattpilot/
│       ├── cache.go         # Indexed process-local charging snapshots and backup fallback
│       ├── wattpilot.go     # API client, caching, pricing logic
│       └── wattpilot_test.go
├── templates/               # Server-side HTML templates
├── static/                  # CSS, JS, icons, PWA manifest
├── infra/                   # Azure Bicep infrastructure-as-code
├── assets/                  # Screenshots and documentation images
├── azure.yaml               # Azure Developer CLI service definition
├── Dockerfile               # Multi-stage Alpine build
└── Makefile                 # Build, run & Docker targets
```

## Makefile Targets

| Target | Description |
|---|---|
| `make build` | Compile the binary |
| `make run` | Run the app using cached data when available |
| `make run-clean` | Delete cached charging data and run the app |
| `make sample-init` | Copy local cache/backups into `data/sample/` for sample mode |
| `make sample` | Run the app with sample data (no API key required) |
| `make clean` | Remove binary and cached data |
| `make docker-build` | Build the Docker image |
| `make docker-run` | Run the Docker container |

## License

This project is provided as-is for personal use.

## Resources

- [BMF Sachbezug Kraftfahrzeug](https://www.bmf.gv.at/themen/steuern/arbeitnehmerinnenveranlagung/pendlerfoerderung-das-pendlerpauschale/sachbezug-kraftfahrzeug.html) — official electricity price reference
- [Wattpilot Data Export](https://data.wattpilot.io/) — Fronius Wattpilot data API
- [Original upstream repo](https://github.com/jetzlstorfer/wattpilot-exporter) — source project by jetzlstorfer
