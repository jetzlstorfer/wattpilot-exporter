# Azure deployment

The app is public and stateless. By default Bicep provisions the resource group, Log Analytics, Container Apps environment and Go app. An **opt-in Static Web Apps frontend** serves public shells/assets independently and proxies only `/api/*` to Go. Neither mode creates user accounts, Wattpilot secrets, personal Blob storage, managed-identity storage grants, or a scheduled sync job.

## New environments

Install Azure CLI, Azure Developer CLI, Docker and Go. Authenticate using your deployment identity (this is infrastructure access, not an app user account), then configure an azd environment:

```sh
azd auth login
azd env new wattpilot-dev
azd env set AZURE_LOCATION swedencentral
azd provision
azd deploy
```

Select your intended subscription through azd. Optional Docker Hub credentials use `DOCKER_USERNAME` / `DOCKER_PASSWORD` for private images. Custom domains use `CUSTOM_DOMAIN_NAME` and `MANAGED_CERTIFICATE_ID`. HTTPS is required in production. No deployment-wide export key is needed: each browser enters its own key in Settings.

The GitHub workflow builds/tests PRs; a merge/push to `main` deploys the image using the existing Azure OIDC deployment identity and Docker Hub credentials. Deployment does not provision infrastructure. There are no post-deploy auth or sync-job hooks.

## Static frontend and existing Go API

The Go Container App uses `minReplicas: 0`. Keeping the HTML on that app makes a first/uncached open depend on container startup. An installed, intact service-worker cache avoids that wait, but is not guaranteed to exist. The static export removes container startup from **all public page and asset requests**, not just repeat offline opens. Only API requests wake Go.

This uses [Azure Static Web Apps with a linked Container App](https://learn.microsoft.com/en-us/azure/static-web-apps/apis-container-apps), which **requires the paid Standard plan**. The API Container App, environment and logging remain; this is not a zero-cost infrastructure change. Linked backends are not supported in PR preview environments, so staging environments are disabled. The frontend defaults to West Europe (separate from the API region) and can be changed with `STATIC_FRONTEND_LOCATION`.

All commands below are operator actions, not implementation-time deployment steps:

1. If this is still the old shared-account installation, complete its protected migration below first. Deploy the new Go image with support for `WATTPILOT_PUBLIC_ORIGIN` **before** routing traffic through Static Web Apps.
2. Record the existing public origin and take a browser backup. **Keep the same scheme, hostname and port at cutover.** IndexedDB, service workers and installed PWA identity are origin-bound. Moving to a new `azurestaticapps.net` hostname does not transfer local data; do not clear storage or uninstall the PWA. If users currently use an Azure-assigned Container App hostname, that hostname cannot be moved to Static Web Apps: a new origin requires explicit backup/restore and re-entering the key. A transparent migration needs an existing custom hostname you control.
3. Set `ENABLE_STATIC_FRONTEND=true`, leave `LINK_STATIC_BACKEND=false`, and run `azd provision` only after approval. This creates the Standard static site but does not link/restrict backend ingress yet. Existing custom-domain parameters still refer to the **Container App**, not Static Web Apps. The API continues using its direct host-origin check unless `WATTPILOT_PUBLIC_ORIGIN` is explicitly supplied; the new site's default origin is selected only when linking is enabled. The existing direct app remains usable during preparation.
4. Build `go run ./cmd/static -out dist` into an empty output directory. Set GitHub repository variables `WATTPILOT_STATIC_APP_NAME` (the `AZURE_STATIC_WEB_APP_NAME` output), `WATTPILOT_RESOURCE_GROUP` and `WATTPILOT_STATIC_FRONTEND_ENABLED=true` to opt into frontend publication after the backend deploy job. Run **Build and Deploy with AZD** from GitHub Actions on the approved `main` revision to publish the frontend before linking. The existing OIDC deployment identity needs Static Web Apps content deployment/token-list permission. The workflow retrieves and masks the deployment token at runtime; do not commit it. The workflow never provisions resources, links the API, changes DNS or disables authentication.
5. Link the API during an approved cutover using `LINK_STATIC_BACKEND=true` and `azd provision`. **Linking changes Container App ingress authentication**, normally restricting it to traffic proxied by the static app. This is infrastructure-to-infrastructure protection, not an app-user sign-in. Schedule it with the hostname cutover rather than treating it as a harmless background provisioning change.
6. On the new site's default hostname, verify public routes and `/api/calculate` with synthetic data/settings before moving the production domain. A page response must be `text/html` with `X-Wattpilot-App-Shell: 11`; API failures must never return HTML. Verify the app works without waiting for the API when loading saved views. For a custom production domain, then configure/validate it on Static Web Apps, set `WATTPILOT_PUBLIC_ORIGIN=https://<existing-hostname>` and provision the API setting. The default hostname is no longer an allowed browser API origin once the production origin is configured. Coordinate DNS, TLS and any removal of the old Container App domain binding in the approved maintenance window; do not assume Bicep transfers domain ownership or certificates.
7. After switching the existing hostname to Static Web Apps, verify **without sign-in**: first-use Settings, returning saved dashboard, all navigation, stalled API behavior, successful synthetic API calculation, offline reopen and service-worker upgrade. Close/reopen all old tabs so waiting workers can activate without discarding drafts. Do not mark the cutover complete until these checks pass. No local database/schema reset is needed.

The static deployment contains the Go-rendered public shells, their assets, the unchanged PWA identity/start URL and routing/security configuration. It has no catch-all SPA fallback: unknown routes remain errors; API errors are not disguised as successful app pages. POST bodies/responses never enter shell caching.

**Rollback:** retain the previous image and static artifact. If moving the hostname back, restore its previous DNS/TLS/ingress configuration and remove `WATTPILOT_PUBLIC_ORIGIN` (or configure the intended public origin). Merely setting `LINK_STATIC_BACKEND=false` does not delete an existing link/auth configuration under incremental ARM deployment. Explicitly unlink using the approved operator process; the linked authentication provider may also need removal before direct traffic works again. Never make an old shared-account revision public. Preserve the hostname and local browser data throughout.

## Migrating an existing shared-account deployment

This is an operator-controlled migration, **not an automatic destructive cleanup**. Incremental Bicep deployment does not delete removed resources or automatically remove a preexisting Easy Auth configuration.

1. Export needed history/settings from the old authenticated installation and preserve an appropriate private backup. Legacy browser snapshots are left untouched but not automatically attributed to a user-entered key.
2. Keep existing authentication enabled while deploying the new stateless image. Confirm the new revision is ready and all traffic is on it. Do not leave an old revision receiving public traffic.
3. While still protected, verify `/dashboard`, `/charts`, `/settings`, `/info` and `/offline-shell` return identity-free shells with `X-Wattpilot-App-Shell: 11`. Verify `/refresh`, `/data-status`, `/offline-snapshot`, `/download`, `/settings/fetch-price` return **410**, not the shared account's data.
4. Only then disable/remove the existing Container App Easy Auth configuration using your normal approved administration process. Confirm a fresh browser can load the public shells. Do not reopen public access to an old image during rollback; restore authentication first if rolling back.
5. Disable and remove the obsolete `wattpilot-daily-sync` job, remove old `WATTPILOT_KEY`/storage environment variables and secret references, and retire unused Key Vault secrets, Blob accounts, identities and grants after checking dependencies and backup/retention needs. The new image ignores those old variables and has no sync binary, but an old job can still run an old image until you retire it.
6. Users close/reopen all old tabs so the new app worker takes over, then enter their own export key. The new database is separate from the legacy one. Never clear all site storage as an upgrade step.

No Azure provisioning, deployment or live resource mutation is needed to validate a pull request.

## Public-host verification and legacy sign-in failures

A successful container image deployment does **not** remove a preexisting Easy Auth gateway. If `/` is public but `/settings`, `/service-worker.js` or `/api/calculate` require sign-in, the app cannot finish offline installation or submit a key. The browser may show `Failed to fetch` when an in-app page fetch follows a cross-origin sign-in redirect. This is a hosting policy failure, not an invalid Wattpilot key or corrupt browser database.

Run the anonymous production smoke check after the rollout:

```sh
node scripts/check-public-host.cjs https://<public-hostname>
```

It does not sign in, follow redirects, use a real key or read browser storage. It checks every public page, the service worker/navigation script, all retired shared-data routes and one synthetic calculation through the public origin. A public landing page alone is not sufficient. The workflow now runs this check after backend and optional static frontend deployment; set `WATTPILOT_PUBLIC_URL` if the canonical production origin changes. It never mutates authentication.

For the fresh-profile browser acceptance check, set `WATTPILOT_TEST_URL` to that same origin and run `npm run test:public-host-browser`. It opens an isolated mobile-sized Edge profile, enters a synthetic key, intercepts the provider-fetch request before transmission, and sends only synthetic data to `/api/calculate`. It verifies Settings navigation, local key saving, the saved dashboard and offline reopen without contacting Wattpilot or reading any existing browser profile.

If legacy authentication remains enabled, follow the protected migration above before changing it. Select the deployment subscription explicitly rather than changing the shared CLI default. Confirm a single stateless revision receives all traffic, then inspect the protected app through Container Apps exec, for example:

```sh
az containerapp exec --subscription <subscription> --resource-group <group> --name wattpilot --revision <verified-revision> --command "wget -S -O /dev/null http://127.0.0.1:8080/settings"
```

Verify each public shell has `X-Wattpilot-App-Shell: 11` and each retired route returns 410 on that same revision. Discard response bodies. Preserve the existing authentication configuration privately for rollback. **Only after these checks and explicit operator approval**, disable the obsolete user-authentication gateway with `az containerapp auth update --subscription <subscription> --resource-group <group> --name wattpilot --enabled false`, then rerun the anonymous smoke check and a synthetic browser key-entry flow. Do not disable the infrastructure-to-infrastructure provider of an intentionally linked Static Web Apps backend; verify that configuration through the static public origin instead.

Do not clear browser data or reinstall the PWA. Existing open tabs can retry Settings; close/reopen tabs afterward if a worker update is waiting. The static-hosting split is a separate operator rollout and remains opt-in.

## Operational boundary

The host processes private keys/data in memory during a request but does not intentionally retain them afterwards; this is not end-to-end encryption or secure memory erasure. TLS, trusted host code, browser-origin security and safe log/trace configuration are essential. Do not record bodies, credential headers, upstream URLs or crash dumps containing request memory. Front-door/access logs should contain only ordinary public paths, never keys.

Application limits are global per process, not per-account caches. Four concurrent API requests and bounded payloads keep memory predictable; upstream and aggregate token buckets return 429 under load. For a broadly advertised service, configure edge/WAF abuse controls appropriate to the host without blindly trusting caller-supplied forwarding headers.

There is no closed-browser ingestion or recovery service. IndexedDB can be evicted. Users need local backups, and every new device requires its own setup.
