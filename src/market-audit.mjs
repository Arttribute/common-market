import { withMarketLock } from './automation.mjs'

export function createMarketAudit({ env, store, group, loadSdk = () => import('@hiero-ledger/sdk') }) {
  const topic = env.HCS_TOPIC_ID
  const enabled = Boolean(/^0\.0\.\d+$/.test(topic ?? '') && env.HEDERA_OPERATOR_ID && env.HEDERA_OPERATOR_KEY)
  let pausedUntil = 0
  let client

  async function record(round, event, stage, receipt) {
    if (!enabled) return
    if (round.communityId && !await store.communities.exists({ _id: round.communityId, group, visibility: 'public' })) return
    // Only machine-generated facts go on the public topic.
    const message = { version: 1, event: event.id, round: round._id, role: event.role, service: round.product, stage, at: event.createdAt,
      ...(receipt && { payment: receipt }) }
    await store.auditRecords.updateOne({ _id: event.id }, { $setOnInsert: { group, topic, round: round._id, message, createdAt: event.createdAt } }, { upsert: true })
  }

  async function flush() {
    if (!enabled || pausedUntil > Date.now()) return 0
    return withMarketLock(store, 'hcs:' + group + ':' + topic, 'The audit worker is busy.', async () => {
      const pending = { group, topic, sequence: { $exists: false }, tries: { $lt: 4 } }
      const records = await store.auditRecords.find({ ...pending,
        $or: [{ nextAttempt: { $exists: false } }, { nextAttempt: { $lte: new Date() } }] }).sort({ createdAt: 1 }).limit(10).lean()
      const batch = []
      let text
      for (const record of records) {
        const next = JSON.stringify([...batch, record].map(item => item.message))
        if (Buffer.byteLength(next, 'utf8') > 1000) break
        batch.push(record)
        text = next
      }
      if (!batch.length) return 0
      if (batch.length < 4 && batch.length === records.length && Date.now() - batch[0].createdAt < 180000
        && !batch.some(record => record.message.payment || record.message.stage === 'finished')) return 0
      const ids = batch.map(item => item._id)
      try {
        const sdk = await loadSdk()
        if (!client) {
          client = (env.HEDERA_NETWORK === 'mainnet' ? sdk.Client.forMainnet() : sdk.Client.forTestnet())
            .setOperator(sdk.AccountId.fromString(env.HEDERA_OPERATOR_ID), sdk.PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY.replace(/^0x/, '')))
            .setRequestTimeout(10000)
        }
        const submitted = await new sdk.TopicMessageSubmitTransaction({ topicId: topic, message: text }).execute(client)
        const receipt = await submitted.getReceipt(client)
        const sequence = Number(receipt.topicSequenceNumber)
        if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('The audit receipt has no topic sequence.')
        await store.auditRecords.updateMany({ _id: { $in: ids } }, { $set: { sequence }, $unset: { nextAttempt: 1 } })
        return ids.length
      } catch (error) {
        const empty = /INSUFFICIENT_(?:PAYER|ACCOUNT)_BALANCE/.test(String(error?.message ?? error))
        pausedUntil = Date.now() + (empty ? 600000 : 60000)
        await store.auditRecords.updateMany(empty ? pending : { _id: { $in: ids } }, {
          $set: { nextAttempt: new Date(pausedUntil) }, ...(!empty && { $inc: { tries: 1 } })
        })
        return 0
      }
    })
  }

  return { topic: enabled ? topic : null, record, flush, close: () => client?.close() }
}
