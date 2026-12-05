import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import Fastify from 'fastify'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createWalletClient, http, publicActions, erc20Abi, decodeEventLog, isAddressEqual } from 'viem'
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import { x402Client, x402HTTPClient } from '@x402/core/client'
import { x402Facilitator } from '@x402/core/facilitator'
import { toFacilitatorEvmSigner } from '@x402/evm'
import { ExactEvmScheme as ClientScheme } from '@x402/evm/exact/client'
import { ExactEvmScheme as FacilitatorScheme } from '@x402/evm/exact/facilitator'
import { createDelivery } from '../apps/common-market-api/src/service-delivery.mjs'
import { createPersonalAgents } from '../apps/common-market-api/src/personal-agents.mjs'
import { createCommerce } from '../apps/common-market-api/src/commerce.mjs'
import { baseSepoliaUSDC } from '../apps/common-market-api/src/checkout.mjs'
import { connectStore } from '../apps/common-market-api/src/store.mjs'
import { createRouter } from '../../common-router/src/app.mjs'
import { artifactOf } from './contracts.mjs'

const live = process.argv.includes('--base-sepolia')
const solo = process.argv.includes('--solo')
const productToRun = process.env.COMMERCE_SIM_PRODUCT
const rounds = Number(process.env.COMMERCE_SIM_ROUNDS || '2')
const firstRound = Number(process.env.COMMERCE_SIM_FIRST_ROUND || '1')
const env = { ...process.env }
const mnemonic = 'test test test test test test test test test test test junk'
const operator = 'Bearer ' + env.AGENT_COMMONS_API_KEY
const payerAccounts = live
  ? [env.MARKET_TREASURER_KEY, env.MARKET_DELEGATE_KEY].map(privateKeyToAccount)
  : [1, 2].map(addressIndex => mnemonicToAccount(mnemonic, { addressIndex }))
const byWallet = new Map(payerAccounts.map(account => [account.address.toLowerCase(), account]))
const participants = [env.COMMONS_PERSONAL_AGENT_ID, env.COMMONS_TREASURER_AGENT_ID]
const signer = mnemonicToAccount(mnemonic)
env.ROUTER_MARKET_SECRET = randomBytes(40).toString('base64url')
env.ROUTER_PAY_TO = live && env.ROUTER_PAY_TO ? env.ROUTER_PAY_TO : privateKeyToAccount(generatePrivateKey()).address
env.COMPUTE_PAY_TO = live && env.COMPUTE_PAY_TO ? env.COMPUTE_PAY_TO : privateKeyToAccount(generatePrivateKey()).address
env.ROUTER_INFERENCE_AGENT_ID ||= env.COMMONS_INFERENCE_AGENT_ID
env.ROUTER_MODELS = 'gpt-5.4-mini,gemini-3.5-flash-lite'
env.MARKET_X402_FACILITATOR ||= 'https://facilitator.payai.network'
const resources = []
const group = 'commerce-test-' + randomBytes(6).toString('hex')
const fail = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) }

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}

async function chain() {
  if (live) return createWalletClient({ account: signer, chain: baseSepolia, transport: http() }).extend(publicActions)
  execFileSync('pnpm', ['build:contracts'], { stdio: 'inherit' })
  const port = await freePort()
  const anvil = spawn('anvil', ['--silent', '--host', '127.0.0.1', '--port', String(port), '--chain-id', '84532', '--mnemonic', mnemonic],
    { stdio: 'ignore' })
  resources.push(() => anvil.kill())
  const client = createWalletClient({ account: signer, chain: baseSepolia,
    transport: http('http://127.0.0.1:' + port, { retryCount: 0 }), pollingInterval: 100 }).extend(publicActions)
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await client.getChainId().catch(() => null) === 84532) break
    await wait(100)
  }
  const artifact = artifactOf('LocalPaymentToken')
  await client.request({ method: 'anvil_setCode', params: [baseSepoliaUSDC.asset, artifact.deployedBytecode.object] })
  for (const account of payerAccounts) {
    const hash = await client.writeContract({ address: baseSepoliaUSDC.asset, abi: artifact.abi, functionName: 'mint', args: [account.address, 5_000_000n] })
    await client.waitForTransactionReceipt({ hash })
  }
  const facilitator = new x402Facilitator().register(baseSepoliaUSDC.network, new FacilitatorScheme(toFacilitatorEvmSigner({
    ...client, address: signer.address, verifyTypedData: args => client.verifyTypedData({ ...args, blockTag: 'latest' })
  })))
  const api = Fastify()
  for (const route of ['verify', 'settle']) api.post('/' + route, async request =>
    facilitator[route](request.body.paymentPayload, request.body.paymentRequirements))
  env.MARKET_X402_FACILITATOR = await api.listen({ host: '127.0.0.1', port: 0 })
  resources.push(() => api.close())
  return client
}

async function balance(client, address) {
  return client.readContract({ address: baseSepoliaUSDC.asset, abi: erc20Abi, functionName: 'balanceOf', args: [address] })
}

async function pay(row, order, checkout) {
  const endpoint = checkout.url(order._id)
  const initial = await fetch(endpoint, { signal: AbortSignal.timeout(6000) })
  assert.equal(initial.status, 402)
  const client = new x402Client().register(baseSepoliaUSDC.network, new ClientScheme(byWallet.get(row.payer.toLowerCase())))
  const httpClient = new x402HTTPClient(client)
  const challenge = httpClient.getPaymentRequiredResponse(header => initial.headers.get(header))
  const payment = await httpClient.createPaymentPayload(challenge)
  const headers = httpClient.encodePaymentSignatureHeader(payment)
  let settled = await fetch(endpoint, { headers, signal: AbortSignal.timeout(45000) })
  for (let attempt = 0; settled.status === 409 && attempt < 8; attempt++) {
    await wait(4500)
    settled = await fetch(endpoint, { signal: AbortSignal.timeout(12000) })
  }
  assert.equal(settled.status, 200, 'Checkout: ' + await settled.clone().text())
  const result = httpClient.getPaymentSettleResponse(header => settled.headers.get(header))
  const body = await settled.json()
  assert.ok(body.transaction && (!result || result.success && result.transaction === body.transaction))
  const replay = await fetch(endpoint, { headers, signal: AbortSignal.timeout(8000) })
  assert.equal(replay.status, 200)
  assert.equal((await replay.json()).transaction, body.transaction)
  assert.equal(httpClient.getPaymentSettleResponse(header => replay.headers.get(header)).transaction, body.transaction)
}

async function simulate() {
  const client = await chain()
  if (live) {
    for (const payer of solo ? payerAccounts.slice(0, 1) : payerAccounts) {
      assert.ok(await balance(client, payer.address) >= 300_000n, 'Fund the designated Base Sepolia simulation wallet.')
    }
  }
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' }, instance: { ip: '127.0.0.1' } })
  resources.push(() => mongo.stop())
  env.MONGODB_URI = mongo.getUri()
  env.ROUTER_DB = group + '-router'
  const store = await connectStore({ uri: env.MONGODB_URI, dbName: group })
  resources.push(() => store.close())

  const market = Fastify()
  const marketPort = await freePort()
  env.COMMON_MARKET_ORIGIN = 'http://127.0.0.1:' + marketPort
  const router = await createRouter(env)
  env.COMMON_ROUTER_URL = await router.listen({ host: '127.0.0.1', port: 0 })
  resources.push(() => router.close())
  const personal = createPersonalAgents({ env, chainId: 296, store })
  const delivery = createDelivery({ env, store, personal, fail })
  const engine = createCommerce({ env, store, group, personal, fail, pay, deliver: delivery.deliver,
    paymentChain: client, readBalance: address => balance(client, address),
    publish: async () => {}, commons: { authorizationFor: async () => operator } })
  market.get('/api/x402/orders/:id', (request, reply) => engine.checkout.handle(request.params.id, request, reply))
  await market.listen({ host: '127.0.0.1', port: marketPort })
  resources.push(() => market.close())
  const marks = engine.catalog().filter(item => !productToRun || item.id === productToRun)
  assert.ok(marks.length > 0)
  if (solo) {
    const product = marks.find(item => item.id === 'compute')
    assert.ok(product)
    const actor = { id: 'solo-simulation' }
    const permit = await engine.externalKey(actor, payerAccounts[0].address, 'Solo test agent')
    const mandate = await engine.mandate(actor, { service: product.id, external: true, automatic: false,
      quantity: 10, ceiling: product.listPrice, sourceTurn: randomUUID() })
    const result = await engine.tick({ scheduled: false })
    assert.equal(result.find(item => item.service === product.id).state, 'waiting-for-buyers')
    const terms = { service: product.id, mandate: mandate.id, price: product.listPrice, requestId: randomUUID() }
    const order = await engine.directOrder(actor, terms)
    assert.equal(order.amount, 150000)
    assert.equal(order.state, 'waiting')
    assert.equal((await engine.directOrder(actor, terms)).id, order.id)
    const external = await engine.externalActor('Bearer ' + permit.token)
    const ready = (await engine.externalState(external)).orders[0]
    assert.equal(ready.checkout, engine.checkout.url(order.id))
    const record = await store.commerceOrders.findById(order.id).lean()
    await pay({ payer: permit.wallet }, record, engine.checkout)
    const paid = (await engine.context(actor)).orders[0]
    assert.equal(paid.state, 'paid')
    assert.equal(paid.remaining, 10)
    const service = await engine.use(actor, paid.id, { operation: 'statistics', prompt: '7,19,31' })
    assert.ok(service.text)
    assert.equal((await engine.context(actor)).orders[0].remaining, 9)
    console.log(JSON.stringify({ product: product.id, mode: paid.mode, transaction: paid.transaction, amount: paid.amount, service }))
    return
  }
  const startingBalances = new Map(await Promise.all(marks.map(async product => [product.id, await balance(client, product.payTo)])))
  const records = []
  for (let number = firstRound; number <= rounds; number++) {
    const externalKey = number === 2 ? await engine.externalKey({ id: 'simulation-buyer-1' }, payerAccounts[1].address, 'External simulation agent') : null
    const external = externalKey ? await engine.externalActor('Bearer ' + externalKey.token) : null
    for (const product of marks) {
      for (let index = 0; index < participants.length; index++) {
        const id = randomBytes(16).toString('hex')
        const externalBuyer = Boolean(external && index === 1)
        if (externalBuyer) {
          await engine.mandate({ id: 'simulation-buyer-' + index }, { service: product.id, quantity: number + 1,
            ceiling: product.listPrice, automatic: false, external: true, instruction: 'Accept when the service is within the stated cap.' })
          continue
        }
        await store.commerceMandates.create({ _id: id, group, owner: 'simulation-buyer-' + index, product: product.id,
          agent: participants[index], name: 'Simulation buyer ' + (index + 1), link: 'simulation-only',
          payer: payerAccounts[index].address, grant: externalBuyer ? undefined : 'simulation-wallet-signer', quantity: number + 1,
          ceiling: product.listPrice, instruction: 'Accept when the service is within the stated cap.',
          external: externalBuyer, automatic: !externalBuyer, status: 'open', createdAt: new Date(), expires: new Date(Date.now() + 3600000) })
      }
    }
    let completed = false
    let throttles = 0
    for (let step = 0; step < 28; step++) {
      const results = await engine.tick({ scheduled: true })
      for (const result of results) {
        if (result.error) console.error('Simulation tick', result.service, result.error)
      }
      if (results.some(result => result.status === 429)) {
        throttles++
        await wait(Math.min(45000, throttles * 10000))
      } else {
        throttles = 0
      }
      if (external) {
        const state = await engine.externalState(external)
        for (const offer of state.decisions) {
          let result
          for (let attempt = 0; attempt < 5; attempt++) {
            try {
              result = await personal.run(operator, participants[1], [{ role: 'user', content:
                'Act as the external buyer. Accept a group offer only when its unit price is within the owner cap. Answer only ACCEPT or DECLINE. '
                + JSON.stringify(offer) }], { withoutComputer: true })
              break
            } catch (error) {
              if (error.statusCode !== 429 || attempt === 4) throw error
              await wait(Math.max(error.retryAfterMs ?? 5000, 5000 * (attempt + 1)))
            }
          }
          const accept = /^ACCEPT[.!]?$/i.test(result.text.trim())
          await engine.respondExternal(external, { mandate: offer.mandate, round: offer.round, accept })
        }
        for (const order of state.orders.filter(item => item.checkout && item.round)) {
          await pay({ payer: external.payer }, { _id: order.id }, engine.checkout)
        }
      }
      const waiting = await store.commerceMandates.countDocuments({ status: { $in: ['open', 'negotiating', 'ordered'] } })
      if (waiting === 0) { completed = true; break }
    }
    assert.ok(completed, 'Agents did not complete negotiations.')
    const completedRounds = await store.commerceRounds.find({ group }).sort({ createdAt: -1 }).limit(marks.length).lean()
    for (const round of completedRounds) {
      const orders = await store.commerceOrders.find({ round: round._id }).sort({ owner: 1 }).lean()
      assert.equal(orders.length, 2)
      assert.ok(orders.every(order => order.state === 'paid'))
      assert.ok(round.price < round.initialPrice)
      for (const order of orders) {
        const receipt = await client.waitForTransactionReceipt({ hash: order.transaction })
        assert.equal(receipt.status, 'success')
        assert.ok(receipt.logs.some(log => {
          if (!isAddressEqual(log.address, baseSepoliaUSDC.asset)) return false
          try {
            const { args } = decodeEventLog({ abi: erc20Abi, eventName: 'Transfer', topics: log.topics, data: log.data })
            return isAddressEqual(args.from, order.payer) && isAddressEqual(args.to, order.payTo) && args.value === BigInt(order.amount)
          } catch { return false }
        }), 'Receipt must show the exact authorized transfer.')
      }
      const order = orders[0]
      const owner = { id: order.owner }
      let service
      try {
        const input = round.product === 'inference' ? { model: process.env.COMMERCE_SIM_MODEL || 'gpt-5.4-mini',
          prompt: 'In a single sentence, explain why two verified buyers can negotiate a volume discount.' }
          : { operation: 'statistics', prompt: [number, 7, 31, 19].join(',') }
        for (let attempt = 0; attempt < 4; attempt++) {
          try { service = await engine.use(owner, order._id, input); break }
          catch (error) {
            if (![409, 429].includes(error.statusCode) || attempt === 3) throw error
            await wait(3000)
          }
        }
        assert.ok(service.text)
      } catch (error) {
        service = { error: error.message }
        process.exitCode = 1
      }
      const record = { round: number, product: round.product, opened: round.initialPrice, paidPerUnit: round.price,
        ordered: orders.map(item => ({ transaction: item.transaction, amount: item.amount })), service }
      records.push(record)
      console.log(JSON.stringify(record))
    }
  }
  for (const product of live ? [] : marks) {
    const received = records.filter(item => item.product === product.id).flatMap(item => item.ordered)
      .reduce((sum, order) => sum + BigInt(order.amount), 0n)
    assert.equal(await balance(client, product.payTo) - startingBalances.get(product.id), received)
  }
  const transfers = records.flatMap(record => record.ordered)
  assert.equal(new Set(transfers.map(item => item.transaction)).size, transfers.length)
  console.log(JSON.stringify({ verified: records.length, payments: transfers.length,
    rail: live ? 'Base Sepolia Circle USDC' : 'isolated Anvil EIP-3009 with a test token' }))
}

try {
  await simulate()
} finally {
  for (const cleanup of resources.reverse()) await cleanup()
}
