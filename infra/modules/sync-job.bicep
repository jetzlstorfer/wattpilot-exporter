param name string
param location string
param tags object = {}
param containerAppsEnvironmentId string
param containerImage string
param keyVaultSecretUri string
param keyVaultIdentityResourceId string
param storageAccountName string
param storageEndpoint string
param dockerUsername string = ''
@secure()
param dockerPassword string = ''

var hasDockerCredentials = !empty(dockerUsername) && !empty(dockerPassword)

resource syncJob 'Microsoft.App/jobs@2024-03-01' = {
  name: name
  location: location
  tags: tags
  identity: {
    type: 'SystemAssigned,UserAssigned'
    userAssignedIdentities: {
      '${keyVaultIdentityResourceId}': {}
    }
  }
  properties: {
    environmentId: containerAppsEnvironmentId
    configuration: {
      triggerType: 'Schedule'
      replicaTimeout: 3600
      replicaRetryLimit: 1
      scheduleTriggerConfig: {
        cronExpression: '0 4 * * *'
        parallelism: 1
        replicaCompletionCount: 1
      }
      secrets: [
        {
          name: 'wattpilot-key'
          keyVaultUrl: keyVaultSecretUri
          identity: keyVaultIdentityResourceId
        }
        ...(hasDockerCredentials ? [
          {
            name: 'docker-password'
            value: dockerPassword
          }
        ] : [])
      ]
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
          name: 'wattpilot-sync'
          image: containerImage
          command: ['/app/wattpilot-sync']
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'WATTPILOT_KEY'
              secretRef: 'wattpilot-key'
            }
            {
              name: 'AZURE_STORAGE_ACCOUNT_NAME'
              value: storageAccountName
            }
            {
              name: 'AZURE_STORAGE_ENDPOINT'
              value: storageEndpoint
            }
            {
              name: 'WATTPILOT_SKIP_DOTENV'
              value: '1'
            }
          ]
        }
      ]
    }
  }
}

output identityPrincipalId string = syncJob.identity.principalId
