import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const region = process.env.AWS_REGION || 'eu-west-1'
const functionName = process.env.AWS_MARKET_FUNCTION || 'common-market-api'
const name = functionName + '-events'
const namespace = 'town'
const apiKey = { authType: 'API_KEY' }
const iam = { authType: 'AWS_IAM' }
const aws = (...args) => JSON.parse(execFileSync('aws', [...args, '--region', region, '--output', 'json'], {
  encoding: 'utf8', env: { ...process.env, AWS_PAGER: '' }
}).trim() || 'null')

const { Role } = aws('lambda', 'get-function-configuration', '--function-name', functionName, '--query', '{Role:Role}')
const api = aws('appsync', 'list-apis').apis.find(item => item.name === name) ?? aws('appsync', 'create-api',
  '--name', name, '--event-config', JSON.stringify({ authProviders: [apiKey, iam], connectionAuthModes: [apiKey],
    defaultPublishAuthModes: [iam], defaultSubscribeAuthModes: [apiKey] })).api
if (api.eventConfig.defaultPublishAuthModes.some(mode => mode.authType !== 'AWS_IAM')) {
  throw new Error('Configure this Event API for IAM publishing before using it.')
}

const scope = aws('appsync', 'list-channel-namespaces', '--api-id', api.apiId).channelNamespaces.find(item => item.name === namespace)
if (!scope) aws('appsync', 'create-channel-namespace', '--api-id', api.apiId, '--name', namespace,
  '--publish-auth-modes', JSON.stringify([iam]), '--subscribe-auth-modes', JSON.stringify([apiKey]))
else if (scope.publishAuthModes?.some(mode => mode.authType !== 'AWS_IAM')) {
  throw new Error('Configure the town namespace for IAM publishing before using it.')
}

aws('iam', 'put-role-policy', '--role-name', Role.split('/').at(-1), '--policy-name', 'CommonMarketEventPublish',
  '--policy-document', JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'appsync:EventPublish',
    Resource: api.apiArn + '/channelNamespace/' + namespace }] }))

const now = Math.floor(Date.now() / 1000)
const key = aws('appsync', 'list-api-keys', '--api-id', api.apiId).apiKeys.find(item => item.expires > now + 7 * 86400)
  ?? aws('appsync', 'create-api-key', '--api-id', api.apiId, '--description', 'Public Common Market subscriptions',
    '--expires', String(now + 364 * 86400)).apiKey

mkdirSync('.market-build', { recursive: true })
writeFileSync('.market-build/live.env', [
  'MARKET_EVENTS_HTTP=' + api.dns.HTTP,
  'MARKET_EVENTS_WS=' + api.dns.REALTIME,
  'MARKET_EVENTS_KEY=' + key.id
].join('\n') + '\n', { mode: 0o600 })
console.log('Common Market Event API ready in ' + region)
