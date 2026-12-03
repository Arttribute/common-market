import artifact from '../out/CollectiveMarket.sol/CollectiveMarket.json'
import { createApp, safeError } from '../src/api.mjs'

let instance

export async function handler(event) {
  try {
    instance ??= createApp(process.env, { serveUI: false, artifact })
      .then(async app => { await app.ready(); return app })
      .catch(error => { instance = undefined; throw error })
    const app = await instance
    if (!event.requestContext && event.source === 'aws.events' && event['detail-type'] === 'Scheduled Event') {
      const response = await app.inject({ method: 'POST', url: '/api/commerce/tick',
        headers: { authorization: 'Bearer ' + process.env.MARKET_OPERATOR_TOKEN },
        payload: { scheduled: true } })
      if (response.statusCode !== 200) throw new Error('Market scheduler was rejected.')
      return response.json()
    }
    const incoming = event.requestContext.http
    const query = event.rawQueryString ? '?' + event.rawQueryString : ''
    const payload = event.body && (event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body)
    const response = await app.inject({
      method: incoming.method,
      url: event.rawPath + query,
      remoteAddress: incoming.sourceIp,
      headers: event.headers || {},
      payload
    })
    const skipped = new Set(['content-length', 'connection', 'transfer-encoding', 'set-cookie'])
    const headers = Object.fromEntries(Object.entries(response.headers)
      .filter(([key]) => !skipped.has(key))
      .map(([key, value]) => [key, String(value)]))
    const cookies = response.headers['set-cookie'] ? [].concat(response.headers['set-cookie']) : undefined
    return { statusCode: response.statusCode, headers, cookies, body: response.body, isBase64Encoded: false }
  } catch (error) {
    console.error('Market initialization failed', safeError(error))
    return {
      statusCode: 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ error: 'The market API is temporarily unavailable.' })
    }
  }
}
