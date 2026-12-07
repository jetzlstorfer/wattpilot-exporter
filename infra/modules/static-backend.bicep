param staticSiteName string
param containerAppId string
param containerAppLocation string

resource site 'Microsoft.Web/staticSites@2024-04-01' existing = {
  name: staticSiteName
}

resource backend 'Microsoft.Web/staticSites/linkedBackends@2024-04-01' = {
  parent: site
  name: 'api'
  properties: {
    backendResourceId: containerAppId
    region: containerAppLocation
  }
}
