import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const name = process.env.AWS_MARKET_FUNCTION || 'common-market-guided-api'
const region = process.env.AWS_REGION || 'eu-west-1'
const archive = resolve('.market-build/aws/common-market-api.zip')
const envNames = [
  'MONGODB_URI', 'MONGODB_DB', 'MARKET_CHAIN_ID', 'MARKET_ADDRESS', 'MARKET_DEPLOYED_BLOCK',
  'MARKET_RPC_URL', 'MARKET_GROUP', 'MARKET_OPERATOR_TOKEN', 'MARKET_MEMBERSHIP_SECRET',
  'AGENT_MODE', 'AGENT_COMMONS_URL', 'AGENT_COMMONS_API_KEY',
  'COMMONS_INFERENCE_AGENT_ID', 'COMMONS_TREASURER_AGENT_ID', 'COMMONS_PERSONAL_AGENT_ID', 'COMMONS_BARGAINING_AGENT_ID', 'COMMONS_SUPPLIER_AGENT_ID',
  'MARKET_TREASURER_KEY', 'MARKET_DELEGATE_KEY', 'MARKET_SUPPLIER_KEY',
  'ENS_RPC_URL', 'ENS_CHAIN_ID', 'ENS_UNIVERSAL_RESOLVER', 'SUPPLIER_ENS_NAMES',
  'HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY', 'HEDERA_NETWORK', 'HCS_TOPIC_ID',
  'ENS_PARENT', 'ENS_RESOLVER_ADDRESS', 'ENS_SIGNER_KEY', 'MARKET_KEY_SECRET', 'SEPOLIA_RPC_URL',
  'BLOX_CHAIN_ID', 'BLOX_ACCOUNT_ADDRESS', 'BLOX_PROOF_FUNDING', 'BLOX_PROOF_ALLOWED', 'BLOX_PROOF_REFUSED_TOKEN', 'BLOX_PROOF_REFUSED_SIGNER',
  'MARKET_EVENTS_HTTP', 'MARKET_EVENTS_WS', 'MARKET_EVENTS_KEY',
  'COMMONS_IDENTITY_ISSUER', 'COMMONS_IDENTITY_CLIENT_ID', 'COMMONS_IDENTITY_CLIENT_SECRET',
  'COMMONS_ACCOUNT_SECRET', 'COMMON_MARKET_ORIGIN',
  'COMMON_ROUTER_URL', 'ROUTER_MARKET_SECRET', 'ROUTER_PAY_TO', 'COMPUTE_PAY_TO', 'MARKET_X402_FACILITATOR',
  'COMMONS_COMPUTE_AGENT_ID', 'COMMONS_COMPUTE_API_KEY', 'COMMONS_COMPUTE_DAILY_LIMIT',
  'COMMONS_ROUTER_SUPPLIER_AGENT_ID', 'COMMONS_OS_SUPPLIER_AGENT_ID'
]
if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI before deploying the API.')
const variables = Object.fromEntries(envNames.filter(key => process.env[key]).map(key => [key, process.env[key]]))

function aws(args, absent) {
  try {
    const result = execFileSync('aws', ['--region', region, '--output', 'json', ...args], {
      encoding: 'utf8', env: { ...process.env, AWS_PAGER: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
    return result ? JSON.parse(result) : undefined
  } catch (error) {
    const reason = error.stderr?.toString() || error.message
    if (absent && reason.includes(absent)) return null
    throw new Error('AWS ' + args.slice(0, 2).join(' ') + ' failed: ' + reason.replace(/mongodb[^\s"']+/gi, '[MongoDB URI]'))
  }
}

const temp = mkdtempSync(join(tmpdir(), 'common-market-aws-'))
try {
  const secrets = join(temp, 'environment.json')
  writeFileSync(secrets, JSON.stringify({ Variables: variables }), { mode: 0o600 })
  const current = aws(['lambda', 'get-function-configuration', '--function-name', name], 'ResourceNotFoundException')
  if (!current) {
    const role = aws(['iam', 'get-role', '--role-name', 'common-market-api-runtime']).Role.Arn
    aws(['lambda', 'create-function', '--function-name', name, '--runtime', 'nodejs22.x', '--architectures', 'arm64',
      '--role', role, '--handler', 'lambda.handler', '--timeout', '55', '--memory-size', '256',
      '--environment', 'file://' + secrets, '--zip-file', 'fileb://' + archive])
    aws(['lambda', 'wait', 'function-active-v2', '--function-name', name])
  } else {
    const digest = createHash('sha256').update(readFileSync(archive)).digest('base64')
    if (digest !== current.CodeSha256) {
      aws(['lambda', 'update-function-code', '--function-name', name, '--zip-file', 'fileb://' + archive])
      aws(['lambda', 'wait', 'function-updated-v2', '--function-name', name])
    }
    const a = current.Environment?.Variables ?? {}
    if (Object.keys(a).length !== Object.keys(variables).length || Object.keys(variables).some(key => variables[key] !== a[key])) {
      aws(['lambda', 'update-function-configuration', '--function-name', name, '--environment', 'file://' + secrets])
      aws(['lambda', 'wait', 'function-updated-v2', '--function-name', name])
    }
  }

  const settings = aws(['lambda', 'get-account-settings'])
  const concurrency = aws(['lambda', 'get-function-concurrency', '--function-name', name])
  const available = settings.AccountLimit.UnreservedConcurrentExecutions
  if (!concurrency?.ReservedConcurrentExecutions && available >= 106) {
    aws(['lambda', 'put-function-concurrency', '--function-name', name, '--reserved-concurrent-executions', '6'])
  }
  const log = '/aws/lambda/' + name
  aws(['logs', 'create-log-group', '--log-group-name', log], 'ResourceAlreadyExistsException')
  aws(['logs', 'put-retention-policy', '--log-group-name', log, '--retention-in-days', '7'])

  const url = aws(['lambda', 'get-function-url-config', '--function-name', name], 'ResourceNotFoundException')
    ?? aws(['lambda', 'create-function-url-config', '--function-name', name, '--auth-type', 'NONE'])
  const policy = aws(['lambda', 'get-policy', '--function-name', name], 'ResourceNotFoundException')
  const statements = policy ? JSON.parse(policy.Policy).Statement : []
  if (!statements.some(statement => statement.Sid === 'CommonMarketPublicUrl')) {
    aws(['lambda', 'add-permission', '--function-name', name, '--statement-id', 'CommonMarketPublicUrl',
      '--action', 'lambda:InvokeFunctionUrl', '--principal', '*', '--function-url-auth-type', 'NONE'])
  }
  if (!statements.some(statement => statement.Sid === 'CommonMarketPublicViaUrl')) {
    aws(['lambda', 'add-permission', '--function-name', name, '--statement-id', 'CommonMarketPublicViaUrl',
      '--action', 'lambda:InvokeFunction', '--principal', '*', '--invoked-via-function-url'])
  }
  if (process.env.AWS_MARKET_WORKER !== 'off' && variables.COMMON_ROUTER_URL && variables.MARKET_OPERATOR_TOKEN) {
    const schedule = 'common-market-commerce'
    const rule = aws(['events', 'put-rule', '--name', schedule, '--schedule-expression', 'rate(1 minute)', '--state', 'ENABLED'])
    const config = aws(['lambda', 'get-function-configuration', '--function-name', name])
    aws(['lambda', 'add-permission', '--function-name', name, '--statement-id', 'CommonMarketCommerceSchedule',
      '--action', 'lambda:InvokeFunction', '--principal', 'events.amazonaws.com', '--source-arn', rule.RuleArn], 'ResourceConflictException')
    const targets = aws(['events', 'put-targets', '--rule', schedule,
      '--targets', JSON.stringify([{ Id: 'CommerceWorker', Arn: config.FunctionArn, RetryPolicy: { MaximumRetryAttempts: 0, MaximumEventAgeInSeconds: 60 } }])])
    if (targets.FailedEntryCount) throw new Error('AWS could not schedule the commerce worker.')
  }
  writeFileSync('.market-build/api-url', url.FunctionUrl + '\n')
  console.log(url.FunctionUrl)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
