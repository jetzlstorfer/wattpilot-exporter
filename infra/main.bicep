targetScope = 'subscription'

@minLength(1)
@maxLength(64)
@description('Name of the environment (e.g., dev, prod)')
param environmentName string

@minLength(1)
@description('Primary location for all resources')
param location string

@secure()
@description('The Wattpilot API key to store in Key Vault')
param wattpilotKey string

@description('Container image to deploy (azd will inject dynamic tag during deploy)')
param containerImage string = 'jetzlstorfer/wattpilot-export:latest'

@description('Docker Hub username for pulling images')
param dockerUsername string = ''

@secure()
@description('Docker Hub password for pulling images')
param dockerPassword string = ''

@description('Entra ID App Registration client ID for Easy Auth (leave empty to skip auth)')
param entraClientId string = ''

@secure()
@description('Entra ID App Registration client secret for Easy Auth')
param entraClientSecret string = ''

@description('Custom domain name (e.g. wattpilot.camlann.net). Leave empty to skip.')
param customDomainName string = ''

@description('Managed certificate resource ID for custom domain. Leave empty to skip.')
param managedCertificateId string = ''

var abbrs = loadJsonContent('abbreviations.json')
// Storage accounts don't allow hyphens; strip them from the environment name
var cleanEnvironmentName = replace(environmentName, '-', '')
var blobStorageName = 'st${uniqueString(subscription().subscriptionId, environmentName, 'settings')}'
var tags = { 'azd-env-name': environmentName }

// Resource Group
resource rg 'Microsoft.Resources/resourceGroups@2022-09-01' = {
  name: '${abbrs.resourceGroup}${environmentName}'
  location: location
  tags: tags
}

// Log Analytics Workspace
module logAnalytics 'modules/log-analytics.bicep' = {
  name: 'log-analytics'
  scope: rg
  params: {
    name: '${abbrs.logAnalyticsWorkspace}${environmentName}'
    location: location
    tags: tags
  }
}

// Key Vault
module keyVault 'modules/key-vault.bicep' = {
  name: 'key-vault'
  scope: rg
  params: {
    name: '${abbrs.keyVault}${environmentName}'
    location: location
    tags: tags
    secretName: 'wattpilot-key'
    secretValue: wattpilotKey
  }
}

// Blob Storage for app settings
module blobStorage 'modules/blob-storage.bicep' = {
  name: 'blob-storage'
  scope: rg
  params: {
    name: blobStorageName
    location: location
    tags: tags
  }
}

// Container Apps Environment
module containerAppsEnv 'modules/container-apps-env.bicep' = {
  name: 'container-apps-env'
  scope: rg
  params: {
    name: '${abbrs.containerAppsEnvironment}${environmentName}'
    location: location
    tags: tags
    logAnalyticsWorkspaceId: logAnalytics.outputs.id
  }
}

// User-assigned managed identity used by Container App to resolve Key Vault secrets
module keyVaultIdentity 'modules/user-assigned-identity.bicep' = {
  name: 'key-vault-identity'
  scope: rg
  params: {
    name: 'id-wattpilot-kv-${environmentName}'
    location: location
    tags: tags
  }
}

// Container App
module containerApp 'modules/container-app.bicep' = {
  name: 'container-app'
  scope: rg
  params: {
    name: 'wattpilot'
    location: location
    tags: tags
    containerAppsEnvironmentId: containerAppsEnv.outputs.id
    containerImage: containerImage
    keyVaultSecretUri: keyVault.outputs.secretUri
    keyVaultIdentityResourceId: keyVaultIdentity.outputs.id
    storageEndpoint: blobStorage.outputs.endpoint
    entraClientId: entraClientId
    entraClientSecret: entraClientSecret
    customDomainName: customDomainName
    managedCertificateId: managedCertificateId
    dockerUsername: dockerUsername
    dockerPassword: dockerPassword
    storageAccountName: storageAccount.outputs.name
  }
}

// Daily scheduled fetch using the same image, managed identities, and Blob data as the web app.
module syncJob 'modules/sync-job.bicep' = {
  name: 'daily-sync-job'
  scope: rg
  params: {
    name: 'wattpilot-daily-sync'
    location: location
    tags: tags
    containerAppsEnvironmentId: containerAppsEnv.outputs.id
    containerImage: containerImage
    keyVaultSecretUri: keyVault.outputs.secretUri
    keyVaultIdentityResourceId: keyVaultIdentity.outputs.id
    storageAccountName: storageAccount.outputs.name
    storageEndpoint: storageAccount.outputs.blobEndpoint
    dockerUsername: dockerUsername
    dockerPassword: dockerPassword
  }
}

// Storage Account for persisting charging data
module storageAccount 'modules/storage-account.bicep' = {
  name: 'storage-account'
  scope: rg
  params: {
    name: '${abbrs.storageAccount}${cleanEnvironmentName}'
    location: location
    tags: tags
  }
}

// Grant the Key Vault identity access to read secrets
module keyVaultAccess 'modules/key-vault-access.bicep' = {
  name: 'key-vault-access'
  scope: rg
  params: {
    keyVaultName: keyVault.outputs.name
    principalId: keyVaultIdentity.outputs.principalId
  }
}

// Grant the Container App's managed identity access to Storage Account
module storageAccountAccess 'modules/storage-account-access.bicep' = {
  name: 'storage-account-access'
  scope: rg
  params: {
    storageAccountName: storageAccount.outputs.name
    principalId: containerApp.outputs.identityPrincipalId
  }
}

// Grant the Container App's managed identity access to Blob Storage
module blobStorageAccess 'modules/blob-storage-access.bicep' = {
  name: 'blob-storage-access'
  scope: rg
  params: {
    storageAccountName: blobStorage.outputs.name
    principalId: containerApp.outputs.identityPrincipalId
  }
}

// Allow the scheduled job to publish the shared charging snapshot and backups.
module syncJobStorageAccess 'modules/storage-account-access.bicep' = {
  name: 'sync-job-storage-access'
  scope: rg
  params: {
    storageAccountName: storageAccount.outputs.name
    principalId: syncJob.outputs.identityPrincipalId
  }
}

module syncJobSettingsStorageAccess 'modules/blob-storage-access.bicep' = {
  name: 'sync-job-settings-storage-access'
  scope: rg
  params: {
    storageAccountName: blobStorage.outputs.name
    principalId: syncJob.outputs.identityPrincipalId
  }
}

output AZURE_RESOURCE_GROUP string = rg.name
output AZURE_CONTAINER_APP_NAME string = containerApp.outputs.name
output AZURE_CONTAINER_APP_FQDN string = containerApp.outputs.fqdn
output AZURE_KEY_VAULT_NAME string = keyVault.outputs.name
output AZURE_STORAGE_ACCOUNT_NAME string = storageAccount.outputs.name
output AZURE_SYNC_JOB_NAME string = 'wattpilot-daily-sync'
