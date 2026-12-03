import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createApp, safeError } from '../src/api.mjs'
import { startLocalChain } from './local-chain.mjs'

let anvil
let mongo
let app
async function close() {
  await app?.close()
  await mongo?.stop()
  anvil?.close()
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close())

try {
  execFileSync('forge', ['build', '--quiet'], { stdio: 'inherit' })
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
  app = await createApp({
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
  })
  const url = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT || 4173) })
  console.log('Common Market is ready at ' + url)
  console.log('Anvil ' + anvil.rpcUrl + ' · test wallet seed in ignored .env.local-wallets')
} catch (error) {
  console.error(safeError(error))
  await close()
  process.exitCode = 1
}
