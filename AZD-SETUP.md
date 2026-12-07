# Azure deployment

The app is a public, stateless Go Container App. Bicep now provisions only the resource group, Log Analytics, Container Apps environment and app. It does not create Entra app authentication, Wattpilot secrets, personal Blob storage, managed-identity storage grants, or a scheduled sync job.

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

## Migrating an existing shared-account deployment

This is an operator-controlled migration, **not an automatic destructive cleanup**. Incremental Bicep deployment does not delete removed resources or automatically remove a preexisting Easy Auth configuration.

1. Export needed history/settings from the old authenticated installation and preserve an appropriate private backup. Legacy browser snapshots are left untouched but not automatically attributed to a user-entered key.
2. Keep existing authentication enabled while deploying the new stateless image. Confirm the new revision is ready and all traffic is on it. Do not leave an old revision receiving public traffic.
3. While still protected, verify `/dashboard`, `/charts`, `/settings`, `/info` and `/offline-shell` return identity-free shells with `X-Wattpilot-App-Shell: 10`. Verify `/refresh`, `/data-status`, `/offline-snapshot`, `/download`, `/settings/fetch-price` return **410**, not the shared account's data.
4. Only then disable/remove the existing Container App Easy Auth configuration using your normal approved administration process. Confirm a fresh browser can load the public shells. Do not reopen public access to an old image during rollback; restore authentication first if rolling back.
5. Disable and remove the obsolete `wattpilot-daily-sync` job, remove old `WATTPILOT_KEY`/storage environment variables and secret references, and retire unused Key Vault secrets, Blob accounts, identities and grants after checking dependencies and backup/retention needs. The new image ignores those old variables and has no sync binary, but an old job can still run an old image until you retire it.
6. Users close/reopen all old tabs for the generation-9 worker, then enter their own export key. The new database is separate from the legacy one. Never clear all site storage as an upgrade step.

No Azure provisioning, deployment or live resource mutation is needed to validate a pull request.

## Operational boundary

The host processes private keys/data in memory during a request but does not intentionally retain them afterwards; this is not end-to-end encryption or secure memory erasure. TLS, trusted host code, browser-origin security and safe log/trace configuration are essential. Do not record bodies, credential headers, upstream URLs or crash dumps containing request memory. Front-door/access logs should contain only ordinary public paths, never keys.

Application limits are global per process, not per-account caches. Four concurrent API requests and bounded payloads keep memory predictable; upstream and aggregate token buckets return 429 under load. For a broadly advertised service, configure edge/WAF abuse controls appropriate to the host without blindly trusting caller-supplied forwarding headers.

There is no closed-browser ingestion or recovery service. IndexedDB can be evicted. Users need local backups, and every new device requires its own setup.
