# Azure Developer CLI (azd) Setup Guide

This guide walks you through provisioning the wattpilot-exporter app on Azure using `azd`, including Azure Key Vault and Azure Blob Storage.

## Prerequisites

### Windows

```bash
# Install Azure Developer CLI
winget install Microsoft.Azd

# Install Azure CLI
winget install Microsoft.AzureCLI
```

### macOS

```bash
# Install Azure Developer CLI
brew tap azure/cli && brew install azd

# Install Azure CLI
brew install azure-cli
```

### Linux (Ubuntu/Debian)

```bash
# Install Azure Developer CLI
curl -fsSL https://aka.ms/install-azd.sh | bash

# Install Azure CLI
curl -sL https://aka.ms/InstallAzureCLIDeb | sudo bash
```

### Verify installations

```bash
azd version
az version
```

### Login to Azure

```bash
azd auth login
```

## Step 1: Initialize the azd environment

**Run from the repository root:**

```bash
cd /path/to/wattpilot-exporter
azd init -e wattpilot-prod
```

This creates a local `.azure/` directory and links the project to `azure.yaml` and the Bicep infrastructure in `infra/`.

## Step 2: Configure environment variables

```bash
# Set the Azure region (available options: eastus, westus, swedencentral, etc.)
azd env set AZURE_LOCATION swedencentral

# Set the Wattpilot API key
azd env set WATTPILOT_KEY <your-wattpilot-api-key>

# Set Docker Hub credentials (required to push the container image)
azd env set DOCKER_USERNAME <your-dockerhub-username>
azd env set DOCKER_PASSWORD <your-dockerhub-token>
```

> **Note on Docker credentials:** Use a Personal Access Token (PAT) instead of your password. Create one at https://hub.docker.com/settings/security.
>
> **Note on container image tags:** `azd deploy` automatically generates unique tags for each deployment (format: `<env-name>-<timestamp>`). You don't need to manually set `CONTAINER_IMAGE` — azd will build, tag, and push the image automatically.

## Step 3: Provision Azure resources

**Run from the repository root:**

```bash
cd /path/to/wattpilot-exporter
azd provision
```

This creates the following resources in Azure:
- **Resource Group** — `rg-<environment-name>`
- **Azure Key Vault** — securely stores `WATTPILOT_KEY` as a secret named `wattpilot-key`
- **Azure Storage Account** — persists fetched charging data in Blob Storage
- **Log Analytics Workspace** — collects container app logs and diagnostics
- **Container Apps Environment** — managed hosting environment
- **Container App** (`wattpilot`) — runs the Go application with:
  - `WATTPILOT_KEY` resolved from **Azure Key Vault secret reference**
  - User-assigned **Managed Identity** for Key Vault secret resolution
  - System-assigned **Managed Identity** for Azure Blob Storage access
  - External ingress on port 8080 (publicly accessible)
  - Resource limits: 0.5 vCPU, 1Gi memory; scales between zero and one replica
- **Container Apps Job** (`wattpilot-daily-sync`) — runs the same image with the Wattpilot key and Blob access to publish a validated charging snapshot and monthly backups daily at 04:00 UTC.

Provisioning typically takes 2-3 minutes.

> **Required for existing environments too:** Run `azd provision` once to create the sync job and its Blob permissions before deploying this change. Provisioning uses `CONTAINER_IMAGE` (or the bootstrap image when unset). After provisioning completes, run `azd deploy`; its post-deploy hook updates the job to the web app's newly built image. The job cannot run the sync command until that image is deployed.

## Step 4: Deploy the application

**Run from the repository root:**

```bash
cd /path/to/wattpilot-exporter
azd deploy
```

This:
1. Builds the Docker image using the repository-root `Dockerfile`, including both the web and sync executables
2. Tags it with a unique identifier (format: `<env-name>-azd-deploy-<timestamp>`)
3. Pushes it to Docker Hub as `jetzlstorfer/wattpilot-export:<unique-tag>`
4. Updates the Container App to use the new image
5. Automatically restarts the container with the new image
6. Runs the cross-platform `azure.yaml` post-deploy hook to update `wattpilot-daily-sync` to that same image and save `CONTAINER_IMAGE` for later provisioning
7. If Easy Auth is enabled, waits for the new single revision to be ready, then opens the public home redirect, Info page, and static assets without changing the login provider or protection of application data

Each deployment creates a new immutable image tag on Docker Hub, allowing easy rollback if needed.
The hook requires Azure CLI access to read the app, update the job, and read/update
the app's authentication configuration in the azd environment's
`AZURE_SUBSCRIPTION_ID`. It fails the deployment if the job has not been provisioned,
its image cannot be updated, the new single revision is not ready within three
minutes, or the authentication policy cannot be read or updated. CI still deploys only; provision new resources separately before the
first deployment.

The public entry-point rule is applied after the new application image is ready, so
existing environments receive it through normal GitHub Actions deployments without
another provisioning run. The only added exclusions are the exact `/` path, `/info`, `/static/*`,
`/favicon.svg`, and `/favicon.ico`; other existing exclusions and provider settings
are preserved. Home redirects signed-out visitors to Info and signed-in visitors
to `/dashboard`; it never renders charging data. The dashboard, charts, settings, downloads, `/offline-snapshot`,
`/offline-shell`, `/data-status`, and `/refresh` remain behind Easy Auth. Missing
or disabled Easy Auth configurations are left unchanged.

Bicep intentionally omits `/` from its exclusions: provisioning may still be
running an older image that serves charging data at home. Only the post-deploy
hook opens home after the latest revision is ready in single-revision mode.
Re-provisioning therefore protects home again until the next `azd deploy`.
Before rolling back to an image from before this routing change, remove the exact
`/` exclusion first. Never use `/*`; `/dashboard` and all data endpoints must
remain protected.

Deployment typically takes 1-2 minutes.

## Recommended Workflow

**For first-time setup, run separately:**

```bash
azd provision  # Create Azure infrastructure (uses bootstrap image)
azd deploy     # Build, push, and deploy your application code
```

**For subsequent updates:**

```bash
azd deploy     # Just redeploy with new code changes
```

To trigger the provisioned job without waiting for 04:00 UTC:

```bash
az containerapp job start --name wattpilot-daily-sync --resource-group rg-<environment-name>
az containerapp job execution list --name wattpilot-daily-sync --resource-group rg-<environment-name> --output table
```

The job updates the shared Blob snapshot, not browser storage. A previously installed
PWA keeps displaying its device-local copy until it reconnects and syncs.

**Full provisioning (if infrastructure already exists):**

```bash
azd up  # Provision + deploy in one command
```

> **Note:** `azd up` on a fresh environment may fail if no container image exists yet. Use the separate `provision` → `deploy` workflow for first-time setup.

## Useful commands

```bash
# List all azd environments
azd env list

# Show all environment variables for current environment
azd env get-values

# View deployed app info (including FQDN)
azd show

# Get only the deployed app URL
azd env get-values | grep AZURE_CONTAINER_APP_FQDN

# Stream container app logs in real-time
az containerapp logs show -n wattpilot -g rg-wattpilot-prod --follow

# View recent logs (last 50 lines)
az containerapp logs show -n wattpilot -g rg-wattpilot-prod --tail 50

# Update the Wattpilot API key in Key Vault directly
az keyvault secret set --vault-name $(azd env get-values | grep AZURE_KEY_VAULT_NAME | cut -d= -f2 | tr -d '"') --name wattpilot-key --value <new-key>

# Restart active revision to pick up updated secret version
az containerapp revision list -n wattpilot -g $(azd env get-values | grep AZURE_RESOURCE_GROUP | cut -d= -f2 | tr -d '"') --query "[?properties.active].name" -o tsv | xargs -I {} az containerapp revision restart -n wattpilot -g $(azd env get-values | grep AZURE_RESOURCE_GROUP | cut -d= -f2 | tr -d '"') --revision {}

# Delete all Azure resources and local environment
azd down

# Delete environment without deleting resources
rm -rf .azure/wattpilot-prod
```

## How it works

```
┌─────────────────────────────────────────────────┐
│                  Azure                          │
│                                                 │
│  ┌──────────────┐     ┌──────────────────────┐  │
│  │  Key Vault   │────▶│  Container App       │  │
│  │  (secret)    │     │  (wattpilot)         │  │
│  └──────────────┘     │  WATTPILOT_KEY       │  │
│                       │  via secretRef       │  │
│  ┌──────────────┐◀────│  Blob Storage        │  │
│  │  Blob        │ RBAC│  access via MSI      │  │
│  │  Storage     │     │                      │  │
│  └──────────────┘     └──────────────────────┘  │
│                                                 │
└─────────────────────────────────────────────────┘
```

The Container App uses a **user-assigned managed identity** with the **Key Vault Secrets User** RBAC role for resolving the `WATTPILOT_KEY` secret reference at runtime, and a **system-assigned managed identity** with **Storage Blob Data Contributor** for persisted data.

## Architecture of provisioned resources

| Resource | Purpose | Location in Bicep |
|---|---|---|
| Resource Group | Groups all resources together | `infra/main.bicep` |
| Log Analytics Workspace | Collects container app logs and diagnostics | `infra/modules/log-analytics.bicep` |
| Azure Key Vault | Securely stores secrets (e.g., `WATTPILOT_KEY`) | `infra/modules/key-vault.bicep` |
| Storage Account | Stores `data/data.json` and monthly backup blobs | `infra/modules/storage-account.bicep` |
| Container Apps Environment | Managed hosting environment for containers | `infra/modules/container-apps-env.bicep` |
| Container App (`wattpilot`) | Runs the Go web application on port 8080 | `infra/modules/container-app.bicep` |
| Managed Identity (User-assigned) | Resolves Key Vault secret references for Container App secrets | `infra/modules/user-assigned-identity.bicep` |
| Managed Identity (System-assigned) | Accesses Blob storage from application code | `infra/modules/container-app.bicep` |
| RBAC Role Assignment | Grants `Key Vault Secrets User` role to user-assigned identity | `infra/modules/key-vault-access.bicep` |
| RBAC Role Assignment | Grants Blob access to the Managed Identity | `infra/modules/storage-account-access.bicep` |

## Resource Cost

The deployment uses Consumption billing rather than a fixed hosting fee:
- **Container Apps**: 0.5 vCPU + 1Gi memory, with zero to one replica. No compute is
  charged while scaled to zero; running replicas are billed for allocated resources.
  The smallest supported allocation is 0.25 vCPU + 0.5Gi, but this deployment does not
  change to that size automatically.
- **Key Vault**: Standard-tier operation charges.
- **Log Analytics**: Usage-based ingestion and retention.
- **Storage**: Stored data, transactions, and applicable transfer charges.

Actual costs depend on traffic, replica running time, and subscription-wide free
allowances. See [Container Apps billing](https://learn.microsoft.com/azure/container-apps/billing)
and the [README](README.md#azure-infrastructure) for a historical production cost
observation. In-memory snapshots reduce repeated storage work, but do not eliminate
platform cold starts or change the configured replica count.

## Troubleshooting

### Container App won't start

Check logs:
```bash
az containerapp logs show -n wattpilot -g rg-wattpilot-prod --follow
```

Common issues:
- `WATTPILOT_KEY` not set in the azd environment — run `azd env set WATTPILOT_KEY <key>` and redeploy
- Key Vault secret not readable — verify the user-assigned identity has `Key Vault Secrets User` on the vault
- Blob access errors on startup — verify the Container App managed identity has `Storage Blob Data Contributor` on the storage account
- Application crashes on startup — check logs above

### Docker push fails with "denied"

Ensure Docker Hub credentials are set:
```bash
azd env set DOCKER_USERNAME <your-username>
azd env set DOCKER_PASSWORD <your-token>
```

Then retry:
```bash
azd deploy
```

### `azd provision` hangs or times out

This is usually just slow Azure deployment. Check progress in the Azure Portal link provided by azd.
