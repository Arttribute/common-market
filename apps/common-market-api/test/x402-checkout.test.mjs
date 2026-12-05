import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { decodeEventLog, encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbiItem } from 'viem'
import { createCheckout, baseSepoliaUSDC } from '../src/checkout.mjs'

test('x402 returns the same confirmation after an RPC delay and never resettles the authorization', async () => {
  const payer = '0x0000000000000000000000000000000000000001'
  const payTo = '0x0000000000000000000000000000000000000002'
  const nonce = '0x' + 'a'.repeat(64)
  const transaction = '0x' + 'b'.repeat(64)
  let order = { _id: 'c'.repeat(32), amount: 22000, product: 'inference', quantity: 1, payer, payTo,
    state: 'waiting', expires: new Date(Date.now() + 180000) }
  let confirmed = false
  let paymentCalls = 0
  let reported = 0
  const store = { commerceOrders: {
    findById: () => ({ lean: async () => ({ ...order }) }),
    updateOne: async (filter, { $set }) => {
      if (order.state !== filter.state) return { modifiedCount: 0 }
      order = { ...order, ...$set }
      return { modifiedCount: 1 }
    },
    findOneAndUpdate: (filter, { $set }) => ({ lean: async () => {
      if (!filter.state.$in.includes(order.state)) return null
      order = { ...order, ...$set }
      return order
    } })
  } }
  const authorizationUsed = parseAbiItem('event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)')
  const logs = [
    { address: baseSepoliaUSDC.asset, topics: encodeEventTopics({ abi: [authorizationUsed], eventName: 'AuthorizationUsed', args: { authorizer: payer, nonce } }), data: '0x' },
    { address: baseSepoliaUSDC.asset, topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: payer, to: payTo } }),
      data: encodeAbiParameters([{ type: 'uint256' }], [22000n]) }
  ]
  assert.equal(decodeEventLog({ abi: erc20Abi, topics: logs[1].topics, data: logs[1].data }).args.value, 22000n)
  const app = Fastify()
  const checkout = createCheckout({ store, origin: 'https://example.test', chain: {
    getBlockNumber: async () => 102n,
    getTransactionReceipt: async () => {
      if (!confirmed) throw new Error('Waiting for the transaction')
      return { status: 'success', logs }
    }
  }, fetcher: async path => {
    if (path.endsWith('/verify')) return Response.json({ isValid: true, payer })
    paymentCalls++
    return Response.json({ success: true, transaction, network: baseSepoliaUSDC.network, payer })
  }, onPaid: async () => { reported++ },
  fail: (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) } })
  app.get('/api/x402/orders/:id', (request, reply) => checkout.handle(request.params.id, request, reply))
  try {
    const url = '/api/x402/orders/' + order._id
    const required = await app.inject({ url })
    assert.equal(required.statusCode, 402)
    assert.ok(required.headers['payment-required'])
    const challenge = required.json()
    const payload = { x402Version: 2, resource: challenge.resource, accepted: challenge.accepts[0],
      payload: { authorization: { from: payer, to: payTo, value: '22000', nonce,
        validBefore: String(Math.floor(Date.now() / 1000) + 120) } } }
    const headers = { 'payment-signature': Buffer.from(JSON.stringify(payload)).toString('base64') }
    assert.equal((await app.inject({ url, headers })).statusCode, 409)
    assert.equal(order.state, 'uncertain')
    assert.equal(order.settlementTransaction, transaction)
    confirmed = true
    const recovered = await app.inject({ url })
    const replay = await app.inject({ url, headers })
    for (const response of [recovered, replay]) {
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().transaction, transaction)
      assert.equal(JSON.parse(Buffer.from(response.headers['payment-response'], 'base64').toString()).transaction, transaction)
    }
    assert.equal(paymentCalls, 1)
    assert.equal(reported, 1)
  } finally { await app.close() }
})
