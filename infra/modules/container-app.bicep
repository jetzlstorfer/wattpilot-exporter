param name string
param location string
param tags object = {}
param containerAppsEnvironmentId string
param containerImage string
param dockerUsername string = ''
@secure()
param dockerPassword string = ''
param customDomainName string = ''
param managedCertificateId string = ''
param publicOrigin string = ''

var hasDockerCredentials = !empty(dockerUsername) && !empty(dockerPassword)
var hasCustomDomain = !empty(customDomainName) && !empty(managedCertificateId)

resource containerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: name
  location: location
  tags: union(tags, { 'azd-service-name': 'wattpilot' })
  properties: {
    managedEnvironmentId: containerAppsEnvironmentId
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        customDomains: hasCustomDomain ? [
          {
            name: customDomainName
            certificateId: managedCertificateId
            bindingType: 'SniEnabled'
          }
        ] : []
      }
      secrets: hasDockerCredentials ? [
        {
          name: 'docker-password'
          value: dockerPassword
        }
      ] : []
      registries: hasDockerCredentials ? [
        {
          server: 'docker.io'
          username: dockerUsername
          passwordSecretRef: 'docker-password'
        }
      ] : []
    }
    template: {
      containers: [
        {
          name: 'wattpilot'
          image: containerImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: empty(publicOrigin) ? [] : [
            {
              name: 'WATTPILOT_PUBLIC_ORIGIN'
              value: publicOrigin
            }
          ]
        }
      ]
      scale: { minReplicas: 0, maxReplicas: 1 }
    }
  }
}

output name string = containerApp.name
output id string = containerApp.id
output fqdn string = containerApp.properties.configuration.ingress.fqdn
