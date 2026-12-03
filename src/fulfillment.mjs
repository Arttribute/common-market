import { createHash } from 'node:crypto'
import { isAddressEqual, verifyMessage } from 'viem'
import { describeDecision } from './agents.mjs'

function fail(message, statusCode) {
  throw Object.assign(new Error(message), { statusCode })
}

export function claimMessage({ chainId, market, round, wallet, nonce, expires, digest }) {
  return [
    'Common Market inference redemption',
    'Chain ' + chainId,
    'Market ' + market.toLowerCase(),
    'Round ' + round,
    'Owner ' + wallet.toLowerCase(),
    'Request ' + nonce,
    'Expires ' + expires,
    'Prompt SHA256 ' + digest
  ].join('\n')
}

export async function redeemPack({ request, wallet, id, market, entry, chainId, signer, agents, store }) {
  const { prompt, nonce, expires, signature } = request
  const now = Math.floor(Date.now() / 1000)
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1400
    || typeof nonce !== 'string' || !/^[0-9a-f-]{36}$/.test(nonce)
    || !Number.isInteger(expires) || expires < now || expires > now + 300
    || typeof signature !== 'string' || !/^0x[0-9a-f]{130}$/i.test(signature)) fail('Sign a fresh, bounded inference request.', 400)

  const digest = createHash('sha256').update(prompt).digest('hex')
  const message = claimMessage({ chainId, market: entry.address, round: id, wallet, nonce, expires, digest })
  if (!await verifyMessage({ address: wallet, message, signature })) fail('The request needs the buyer wallet signature.', 403)

  const round = await market.read('getRound', [id])
  if (round.phase !== 3) fail('The purchasing round has not settled.', 409)
  const quote = await market.read('getQuote', [id, round.winningQuote])
  if (!isAddressEqual(quote.supplier, signer.address)) fail('The supplier for this purchase fulfils its own allocations.', 409)
  const mandate = await market.read('getMandate', [id, wallet])
  if (!mandate.allocatedPacks) fail('This wallet has no allocated inference packs.', 409)

  const usageId = entry._id + ':' + id.toString() + ':' + wallet.toLowerCase()
  await store.usage.updateOne({ _id: usageId }, { $setOnInsert: { used: 0, claims: [] } }, { upsert: true })
  const usage = await store.usage.findById(usageId).lean()
  const staleAt = new Date(Date.now() - 90_000)
  for (const claim of usage.claims) {
    if (claim.state !== 'pending' || claim.startedAt >= staleAt) continue
    await store.usage.updateOne({
      _id: usageId, claims: { $elemMatch: { nonce: claim.nonce, state: 'pending', startedAt: { $lt: staleAt } } }
    }, { $inc: { used: -1 }, $set: { 'claims.$.state': 'failed' } })
  }
  const previous = usage.claims.find(claim => claim.nonce === nonce)
  if (previous) {
    if (previous.digest === digest && previous.state === 'done') return { text: previous.text, taskId: previous.taskId }
    fail('This request has already been used. Sign a new request to try again.', 409)
  }

  const reserved = await store.usage.updateOne({
    _id: usageId, used: { $lt: mandate.allocatedPacks }, 'claims.nonce': { $ne: nonce }
  }, {
    $inc: { used: 1 },
    $push: { claims: { nonce, digest, state: 'pending', startedAt: new Date() } }
  })
  if (!reserved.modifiedCount) fail('No inference packs remain for this wallet.', 409)

  let text
  let agent
  try {
    const result = await agents.run({ role: 'inference', task: 'inference', input: { prompt } })
    if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 2500) {
      throw new Error('The inference agent returned an invalid response.')
    }
    text = result.text
    agent = describeDecision(result)
    const updated = await store.usage.updateOne({
      _id: usageId, claims: { $elemMatch: { nonce, state: 'pending' } }
    }, { $set: { 'claims.$.state': 'done', 'claims.$.text': text, 'claims.$.taskId': agent.taskId } })
    if (!updated.modifiedCount) fail('This request expired before the response arrived.', 409)
  } catch (error) {
    await store.usage.updateOne({
      _id: usageId, claims: { $elemMatch: { nonce, state: 'pending' } }
    }, { $inc: { used: -1 }, $set: { 'claims.$.state': 'failed' } })
    throw error
  }
  await store.reports.create({ marketId: entry._id, round: id.toString(), kind: 'inference', report: {
    owner: wallet, agent: { source: agent.source, taskId: agent.taskId, reason: 'One paid inference pack was fulfilled.' }
  } })
  return { text, taskId: agent.taskId }
}
