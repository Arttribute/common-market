import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { toHex } from 'viem'
import { createApp } from '../apps/common-market-api/src/api.mjs'
import { claimMessage } from '../apps/common-market-api/src/fulfillment.mjs'
import { startLocalChain } from './local-chain.mjs'

execFileSync('pnpm', ['build:contracts'], { stdio: 'inherit' })
const mongo = process.env.LOCAL_MONGODB_URI ? null : await MongoMemoryServer.create({
  binary: { version: '8.0.14' }, instance: { ip: '127.0.0.1' }
})
let chain
let app
const token = 'smoke-operator-' + randomUUID()
try {
  chain = await startLocalChain()
  const { address, deployedBlock, accounts, wallets, connection } = chain
  const actualAgents = process.env.AGENT_MODE === 'commons'
  const fulfillmentAvailable = actualAgents && Boolean(process.env.COMMONS_INFERENCE_AGENT_ID)
  const privateKey = index => toHex(accounts[index].getHdKey().privateKey)
  app = await createApp({
    ...process.env,
    MONGODB_URI: mongo ? mongo.getUri() : process.env.LOCAL_MONGODB_URI,
    MONGODB_DB: 'common_market_smoke',
    MARKET_CHAIN_ID: '31337', MARKET_RPC_URL: chain.rpcUrl, MARKET_ADDRESS: address,
    MARKET_DEPLOYED_BLOCK: deployedBlock.toString(), MARKET_GROUP: 'smoke-' + randomUUID(),
    MARKET_OPERATOR_TOKEN: token, MARKET_MEMBERSHIP_SECRET: token,
    MARKET_TREASURER_KEY: privateKey(1), MARKET_DELEGATE_KEY: privateKey(7),
    MARKET_SUPPLIER_KEY: privateKey(5), SUPPLIER_ENS_NAMES: '{}'
  })
  const root = '/api/markets/' + address
  async function http(method, url, data, status = 200) {
    const response = await app.inject({
      method, url, headers: { authorization: 'Bearer ' + token }, ...(data ? { payload: data } : {})
    })
    assert.equal(response.statusCode, status, method + ' ' + url + ': ' + response.body)
    return response.json()
  }
  async function write(index, action, input = {}, round = '1') {
    const { transaction } = await http('POST', root + '/prepare', { wallet: accounts[index].address, action, input, round })
    const hash = await wallets[index].sendTransaction({ to: transaction.to, value: BigInt(transaction.value), data: transaction.data })
    assert.equal((await connection.client.waitForTransactionReceipt({ hash, pollingInterval: 100 })).status, 'success')
  }

  const started = (await connection.client.getBlock()).timestamp
  await write(0, 'openRound', { deadline: Number(started) + 3600, minimumMembers: 2 })
  for (const index of [3, 4]) {
    const { person } = await http('POST', root + '/credential', { reference: randomUUID() })
    await write(0, 'admit', { owner: accounts[index].address, person })
    if (index === 3) {
      await http('POST', root + '/prepare', {
        action: 'admit', wallet: accounts[0].address, input: { owner: accounts[8].address, person }
      }, 409)
    }
    await write(index, 'commit', { packs: 2, price: 65, latency: 210, retention: fulfillmentAvailable, delegate: accounts[7].address })
  }
  await write(0, 'beginBidding')
  for (const index of [5, 6]) await write(0, 'setSupplier', { supplier: accounts[index].address, allowed: true })
  if (actualAgents) {
    const result = await http('POST', root + '/supplier-quote', {
      round: '1', minPrice: 44, maxPrice: 46, minPacks: 4, maxPacks: 8,
      latency: 100, retention: fulfillmentAvailable, apply: true
    }, 201)
    assert.ok(result.agent.taskId && result.transaction.hash)
  } else {
    await write(5, 'submitQuote', { revision: toHex('supplier', { size: 32 }), price: 45,
      minPacks: 4, maxPacks: 8, latency: 100, retention: false })
  }
  await write(6, 'submitQuote', { revision: toHex('second', { size: 32 }), price: 59,
    minPacks: 4, maxPacks: 8, latency: 110, retention: false })
  const market = await http('GET', root)
  const selected = market.round.offers.find(offer => offer.price < 50)
  assert.equal(market.round.fundedMembers, 2)
  if (actualAgents) {
    const assessment = await http('POST', root + '/review', { round: '1', referencePrice: 50, apply: true }, 201)
    assert.equal(assessment.recommendation?.id, selected.id, JSON.stringify(assessment.reviewed))
    assert.equal(assessment.reviewed.find(offer => offer.price === 59).approved, false)
  } else {
    await write(1, 'reviewQuote', { quote: selected.id, approved: true })
  }
  for (const index of [3, 4]) {
    if (actualAgents) {
      const vote = await http('POST', root + '/mandate-decision', {
        round: '1', quote: selected.id, wallet: accounts[index].address, apply: true
      }, 201)
      assert.ok(vote.accept && vote.transaction.hash)
    } else {
      await write(index, 'acceptQuote', { quote: selected.id, owner: accounts[index].address })
    }
  }
  await write(0, 'settle', { quote: selected.id })
  const settled = await http('GET', root + '?wallet=' + accounts[3].address)
  assert.equal(settled.round.phase, 3)
  assert.equal(settled.round.escrowed, '0')
  assert.equal(settled.round.settledPacks, '4')
  assert.equal(settled.account.lastAllocation, 2)
  const history = await http('GET', root + '/history')
  assert.ok(history.logs.some(item => item.name === 'Settled'))
  if (actualAgents) assert.equal(history.recordings.length, 4)
  if (fulfillmentAvailable) {
    const prompt = 'In a few words, what does escrow hold?'
    const nonce = randomUUID()
    const expires = Math.floor(Date.now() / 1000) + 120
    const owner = accounts[3].address
    const digest = createHash('sha256').update(prompt).digest('hex')
    const signature = await accounts[3].signMessage({ message: claimMessage({
      chainId: 31337, market: address, round: 1n, wallet: owner, nonce, expires, digest
    }) })
    const claim = { prompt, nonce, expires, signature, wallet: owner, round: '1' }
    const delivered = await http('POST', root + '/redeem', claim, 201)
    assert.ok(delivered.taskId && delivered.text)
    const retry = await http('POST', root + '/redeem', claim, 201)
    assert.deepEqual(delivered, retry)
  }
  console.log('Escrow, duplicate admission, supplier bids, treasury review, delegation, allocations and audit history verified on Anvil'
    + (actualAgents ? ' with live Agent Commons tasks.' : '.'))
} finally {
  await app?.close()
  chain?.close()
  await mongo?.stop()
}
