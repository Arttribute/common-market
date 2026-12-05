import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createApp, safeError } from '../apps/common-market-api/src/api.mjs'
import { startLocalChain } from './local-chain.mjs'

let anvil
let mongo
let app
let frontend
let closing
function close() {
  closing ??= (async () => {
    frontend?.kill()
    await app?.close()
    await mongo?.stop()
    anvil?.close()
  })()
  return closing
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close())

async function isolatedEnvironment() {
  let uri = process.env.LOCAL_MONGODB_URI
  if (!uri) {
    mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' }, instance: { ip: '127.0.0.1' } })
    uri = mongo.getUri()
  }
  anvil = await startLocalChain()
  const operator = randomBytes(32).toString('hex')
  const block = await anvil.connection.client.getBlock()
  await anvil.connection.client.waitForTransactionReceipt({
    hash: await anvil.wallets[0].writeContract({
      abi: anvil.connection.artifact.abi, address: anvil.address,
      functionName: 'openRound', args: [block.timestamp + 86400n, 2]
    }), pollingInterval: 100
  })
  writeFileSync('.env.local-wallets', 'LOCAL_MNEMONIC="' + anvil.mnemonic + '"\nMARKET_OPERATOR_TOKEN=' + operator + '\n', { mode: 0o600 })
  console.log('Anvil ' + anvil.rpcUrl + ' · test wallet seed in ignored .env.local-wallets')
  return {
    ...process.env,
    MONGODB_URI: uri,
    MARKET_CHAIN_ID: '31337',
    MARKET_RPC_URL: anvil.rpcUrl,
    MARKET_ADDRESS: anvil.address,
    MARKET_DEPLOYED_BLOCK: anvil.deployedBlock.toString(),
    MARKET_GROUP: 'local-' + randomUUID(),
    MARKET_OPERATOR_TOKEN: operator,
    MARKET_MEMBERSHIP_SECRET: randomBytes(32).toString('hex'),
    MARKET_TREASURER_KEY: '',
    MARKET_DELEGATE_KEY: '',
    MARKET_SUPPLIER_KEY: ''
  }
}

try {
  execFileSync('pnpm', ['build:contracts'], { stdio: 'inherit' })
  const env = process.argv.includes('--configured') ? process.env : await isolatedEnvironment()
  app = await createApp(env)
  const api = await app.listen({ host: '127.0.0.1', port: 0 })
  const host = process.env.HOST || '127.0.0.1'
  const port = process.env.PORT || '4173'
  frontend = spawn('pnpm', ['--filter', 'common-market-app', 'dev', '--hostname', host, '--port', port], {
    stdio: 'inherit',
    env: { ...process.env, MARKET_API_ORIGIN: api }
  })
  const [code] = await once(frontend, 'exit')
  if (code) process.exitCode = code
  await close()
} catch (error) {
  console.error(safeError(error))
  await close()
  process.exitCode = 1
}
