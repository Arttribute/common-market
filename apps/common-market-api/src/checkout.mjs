import { createHash } from 'node:crypto'
import { getAddress, isAddress, parseAbiItem, decodeEventLog } from 'viem'

export const baseSepoliaUSDC = {
  network: 'eip155:84532',
  asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  extra: { name: 'USDC', version: '2' }
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()
const hash = value => createHash('sha256').update(value).digest('hex')
const encode = object => Buffer.from(JSON.stringify(object)).toString('base64')
const txHash = /^0x[0-9a-f]{64}$/i
const authorizationUsed = parseAbiItem('event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)')
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')

export function createCheckout({ store, origin, facilitator = 'https://x402.org/facilitator', fetcher = fetch, fail, onPaid, chain }) {
  function terms(order) {
    return {
      scheme: 'exact', ...baseSepoliaUSDC, payTo: getAddress(order.payTo),
      amount: String(order.amount), maxTimeoutSeconds: 120
    }
  }

  function url(id) { return origin + '/api/x402/orders/' + id }
  function resource(order) {
    return { url: url(order._id), description: 'Common Market order for ' + order.product, mimeType: 'application/json' }
  }
  function receipt(order) {
    return { id: order._id, service: order.product, quantity: order.quantity, amount: order.amount,
      network: baseSepoliaUSDC.network, transaction: order.transaction, payer: order.payer, recipient: order.payTo }
  }
  function paidResponse(reply, order, settled) {
    const response = settled ?? { success: true, transaction: order.transaction, network: baseSepoliaUSDC.network, payer: order.payer }
    return reply.header('PAYMENT-RESPONSE', encode(response)).send(receipt(order))
  }

  async function call(path, body) {
    const response = await fetcher(facilitator + '/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(path === 'settle' ? 26000 : 7000)
    })
    if (!response.ok) throw new Error('Payment facilitator returned ' + response.status)
    return response.json()
  }

  function authorization(header, order, required) {
    let payment
    try { payment = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) } catch { fail('Invalid x402 payment signature.', 400) }
    const accepted = payment?.accepted
    const a = payment?.payload?.authorization
    if (payment?.x402Version !== 2 || payment.resource?.url !== url(order._id) || !accepted
      || accepted.scheme !== required.scheme || accepted.network !== required.network
      || accepted.amount !== required.amount || !same(accepted.asset, required.asset) || !same(accepted.payTo, required.payTo)
      || !same(a?.from, order.payer) || !same(a?.to, required.payTo) || a?.value !== required.amount
      || !txHash.test(a?.nonce ?? '') || !/^\d{1,12}$/.test(a?.validBefore ?? '')
      || Number(a.validBefore) > Math.floor(Date.now() / 1000) + 180) {
      fail('The signed payment does not match this order.', 422)
    }
    return { payment, nonce: a.nonce, authorizationId: hash(required.network + '/' + a.from.toLowerCase() + '/' + a.nonce.toLowerCase()) }
  }

  async function markPaid(order, transaction) {
    const updated = await store.commerceOrders.findOneAndUpdate({ _id: order._id, state: { $in: ['settling', 'uncertain'] } },
      { $set: { state: 'paid', transaction, paidAt: new Date() } }, { returnDocument: 'after' }).lean()
    if (updated) await onPaid?.(updated).catch(() => {})
    return updated ?? store.commerceOrders.findById(order._id).lean()
  }

  async function reconcile(order) {
    if (!chain || !['settling', 'uncertain'].includes(order.state) || !order.paymentNonce || !order.paymentBlock) return order
    try {
      const fromBlock = BigInt(order.paymentBlock)
      const actualBlock = await chain.getBlockNumber()
      const toBlock = actualBlock < fromBlock + 240n ? actualBlock : fromBlock + 240n
      if (order.settlementTransaction && await confirmedTransfer(order, order.settlementTransaction).catch(() => false)) {
        return markPaid(order, order.settlementTransaction)
      }
      const used = await chain.getLogs({ address: baseSepoliaUSDC.asset, event: authorizationUsed,
        args: { authorizer: getAddress(order.payer), nonce: order.paymentNonce }, fromBlock, toBlock })
      const transaction = used.find(entry => entry.transactionHash)?.transactionHash
      if (!transaction) return order
      if (await confirmedTransfer(order, transaction)) return markPaid(order, transaction)
    } catch { /* A failed chain check leaves the payment protected from another attempt. */ }
    return order
  }

  async function confirmedTransfer(order, transaction) {
    const confirmed = await chain.getTransactionReceipt({ hash: transaction })
    if (confirmed.status !== 'success') return false
    const events = confirmed.logs.flatMap(log => {
      if (!same(log.address, baseSepoliaUSDC.asset)) return []
      try { return [decodeEventLog({ abi: [authorizationUsed, transfer], topics: log.topics, data: log.data })] }
      catch { return [] }
    })
    return events.some(event => event.eventName === 'AuthorizationUsed' && same(event.args.authorizer, order.payer) && same(event.args.nonce, order.paymentNonce))
      && events.some(event => event.eventName === 'Transfer' && same(event.args.from, order.payer) && same(event.args.to, order.payTo)
        && event.args.value === BigInt(order.amount))
  }

  async function handle(id, request, reply) {
    if (!/^[a-f0-9]{32}$/.test(id)) fail('Order unavailable.', 404)
    const order = await store.commerceOrders.findById(id).lean()
    if (!order) fail('Order unavailable.', 404)
    if (order.state === 'paid') return paidResponse(reply, order)
    if (order.state === 'cancelled') fail('The buyer withdrew this order.', 410)
    if (order.state === 'settling' || order.state === 'uncertain') {
      const settled = await reconcile(order)
      if (settled.state === 'paid') return paidResponse(reply, settled)
      fail('Settlement is being checked. Use the existing order before trying another payment.', 409)
    }
    if (order.expires <= new Date()) fail('This offer has expired.', 410)
    if (order.external && !await store.externalPermits.exists({ group: order.group, owner: order.owner, wallet: order.payer, expires: { $gt: new Date() } })) {
      fail('This order needs its authorized external wallet connection.', 403)
    }
    const required = terms(order)
    const header = request.headers['payment-signature']
    if (!header) {
      const challenge = { x402Version: 2, resource: resource(order), accepts: [required] }
      return reply.code(402).header('PAYMENT-REQUIRED', encode(challenge)).send(challenge)
    }
    if (typeof header !== 'string' || header.length > 9000 || !isAddress(order.payer)) fail('Invalid x402 signature.', 400)
    const { payment, nonce, authorizationId } = authorization(header, order, required)
    const payload = { x402Version: 2, paymentPayload: payment, paymentRequirements: required }
    const validated = await call('verify', payload)
    if (!validated.isValid || !same(validated.payer, order.payer)) fail('Payment verification failed.', 422)

    const block = await chain?.getBlockNumber().catch(() => null)
    if (chain && block == null) fail('The payment network is unavailable. Try this order again shortly.', 503)
    const claimed = await store.commerceOrders.updateOne({ _id: id, state: 'waiting', expires: { $gt: new Date() } },
      { $set: { state: 'settling', authorizationId, paymentNonce: nonce, ...(block != null && { paymentBlock: block.toString() }) } }).catch(error => {
      if (error.code === 11000) fail('This authorization belongs to another order.', 409)
      throw error
    })
    if (!claimed.modifiedCount) fail('This order is already being settled.', 409)
    let settled
    try { settled = await call('settle', payload) } catch { /* Preserve the claim until consensus can be checked. */ }
    if (!settled?.success || settled.network !== required.network || !same(settled.payer, order.payer) || !txHash.test(settled.transaction ?? '')) {
      console.warn('x402 settlement pending', id, /^[a-z0-9_]{1,100}$/.test(settled?.errorReason ?? '') ? settled.errorReason : 'unknown')
      await store.commerceOrders.updateOne({ _id: id, state: 'settling' }, { $set: { state: 'uncertain' } })
      fail('The payment result is unresolved. Review this order before paying again.', 409)
    }
    if (chain && !await confirmedTransfer({ ...order, paymentNonce: nonce }, settled.transaction).catch(() => false)) {
      await store.commerceOrders.updateOne({ _id: id, state: 'settling' },
        { $set: { state: 'uncertain', settlementTransaction: settled.transaction } })
      fail('The transaction is awaiting confirmation. Check this order for the receipt.', 409)
    }
    return paidResponse(reply, await markPaid(order, settled.transaction), settled)
  }

  return { handle, terms, url, receipt, reconcile }
}
