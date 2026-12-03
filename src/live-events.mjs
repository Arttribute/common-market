import { createHash } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import { isAddressEqual } from 'viem'
import { jsonSafe } from './chain.mjs'

export function createLiveEvents(env) {
  const { MARKET_EVENTS_HTTP: host, MARKET_EVENTS_WS: realtime, MARKET_EVENTS_KEY: key } = env
  const scope = createHash('sha256').update((env.MARKET_CHAIN_ID || '296') + '/' + (env.MARKET_GROUP || 'hedera-testnet'))
    .digest('hex').slice(0, 16)
  const config = host && realtime && key ? { host, realtime, key, scope } : null
  const aws = config && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY ? new AwsClient({
    accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN,
    service: 'appsync', region: env.AWS_REGION || 'eu-west-1', retries: 0
  }) : null

  async function publish(room, type) {
    if (!aws) return
    try {
      const response = await aws.fetch('https://' + host + '/event', { method: 'POST',
        headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(1800),
        body: JSON.stringify({ channel: '/town/' + scope + '/' + room.toLowerCase(), events: [JSON.stringify({ type })] }) })
      if (!response.ok) console.warn('Event delivery returned HTTP ' + response.status)
    } catch {
      console.warn('Live event delivery was interrupted.')
    }
  }

  return { config, publish }
}

export function createTransactionActivity({ store, connection, markets, broadcast, fail }) {
  async function record(entry, hash) {
    if (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(hash)) fail('Enter a valid transaction hash.', 400)
    const _id = entry._id + ':' + hash.toLowerCase()
    if (await store.transactions.exists({ _id })) return { recorded: false }
    let receipt
    try { receipt = await connection.client.getTransactionReceipt({ hash }) }
    catch (error) {
      if (error.name === 'TransactionReceiptNotFoundError') fail('The transaction is awaiting confirmation.', 409)
      throw error
    }
    if (receipt.status !== 'success') fail('Only confirmed collective actions can be shared.', 400)
    const logs = receipt.logs.filter(log => isAddressEqual(log.address, entry.address))
    if (!logs.length) fail('This transaction has no activity in the collective.', 400)
    const { timestamp } = await connection.client.getBlock({ blockNumber: receipt.blockNumber })
    if (timestamp < Math.floor(Date.now() / 1000) - 600) fail('This action is already in the chain’s history window.', 400)
    const events = jsonSafe(logs.map(log => markets.eventFromLog(log, Number(timestamp))))
    try { await store.transactions.create({ _id, marketId: entry._id, events }) }
    catch (error) {
      if (error.code === 11000) return { recorded: false }
      throw error
    }
    if (entry.liveAllowed) await broadcast(entry.address, 'chain')
    return { recorded: true }
  }

  return { record }
}
