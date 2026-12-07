targetScope = 'subscription'

@minLength(1)
@maxLength(64)
param environmentName string
@minLength(1)
param location string
param containerImage string = 'jetzlstorfer/wattpilot-export:latest'
param dockerUsername string = ''
@secure()
param dockerPassword string = ''
param customDomainName string = ''
param managedCertificateId string = ''
param enableStaticFrontend bool = false
// Linking changes backend ingress authentication. Enable only during the approved cutover.
param linkStaticBackend bool = false
param staticFrontendLocation string = 'westeurope'
param publicOrigin string = ''

var abbrs = loadJsonContent('abbreviations.json')
var tags = { 'azd-env-name': environmentName }

resource rg 'Microsoft.Resources/resourceGroups@2022-09-01' = {
  name: '${abbrs.resourceGroup}${environmentName}'
  location: location
  tags: tags
}

module logAnalytics 'modules/log-analytics.bicep' = {
  name: 'log-analytics'
  scope: rg
  params: {
    name: '${abbrs.logAnalyticsWorkspace}${environmentName}'
    location: location
    tags: tags
  }
}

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

module staticFrontend 'modules/static-frontend.bicep' = if (enableStaticFrontend) {
  name: 'static-frontend'
  scope: rg
  params: {
    name: 'wattpilot-${uniqueString(rg.id)}'
    location: staticFrontendLocation
    tags: tags
  }
}

module containerApp 'modules/container-app.bicep' = {
  name: 'container-app'
  scope: rg
  params: {
    name: 'wattpilot'
    location: location
    tags: tags
    containerAppsEnvironmentId: containerAppsEnv.outputs.id
    containerImage: containerImage
    customDomainName: customDomainName
    managedCertificateId: managedCertificateId
    dockerUsername: dockerUsername
    dockerPassword: dockerPassword
    publicOrigin: enableStaticFrontend && linkStaticBackend ? (empty(publicOrigin) ? 'https://${staticFrontend!.outputs.hostname}' : publicOrigin) : publicOrigin
  }
}

module staticBackend 'modules/static-backend.bicep' = if (enableStaticFrontend && linkStaticBackend) {
  name: 'static-backend'
  scope: rg
  params: {
    staticSiteName: staticFrontend!.outputs.name
    containerAppId: containerApp.outputs.id
    containerAppLocation: location
  }
}

output AZURE_RESOURCE_GROUP string = rg.name
output AZURE_CONTAINER_APP_NAME string = containerApp.outputs.name
output AZURE_CONTAINER_APP_FQDN string = containerApp.outputs.fqdn
output AZURE_STATIC_WEB_APP_NAME string = enableStaticFrontend ? staticFrontend!.outputs.name : ''
output AZURE_STATIC_WEB_APP_HOSTNAME string = enableStaticFrontend ? staticFrontend!.outputs.hostname : ''
