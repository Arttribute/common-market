import { createHmac } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { withMarketLock } from './automation.mjs'

export function createDelivery({ env, personal, store, fail, fetcher = fetch }) {
  const router = env.COMMON_ROUTER_URL ? new URL(env.COMMON_ROUTER_URL).origin : null
  const computeBase = '/v1/compute/computers'
  const auth = 'Bearer ' + (env.COMMONS_COMPUTE_API_KEY || env.AGENT_COMMONS_API_KEY)

  async function routerCall(path, body) {
    if (!router || !env.ROUTER_MARKET_SECRET) fail('CommonRouter is unavailable.', 503)
    const requestBody = JSON.stringify(body)
    const timestamp = String(Date.now())
    const signature = createHmac('sha256', env.ROUTER_MARKET_SECRET).update([timestamp, 'POST', path, requestBody].join('\n')).digest('hex')
    const response = await fetcher(router + path, { method: 'POST', body: requestBody, redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-market-timestamp': timestamp, 'x-market-signature': signature },
      signal: AbortSignal.timeout(path === '/internal/completions' ? 45000 : 9000) })
    if (!response.ok) fail('CommonRouter could not deliver this request.', response.status >= 400 && response.status < 500 ? response.status : 503)
    return response.json()
  }

  async function models() {
    if (!router) return []
    const response = await fetcher(router + '/v1/models', { redirect: 'error', signal: AbortSignal.timeout(9500) })
    if (!response.ok) fail('Model discovery is unavailable.', 503)
    return (await response.json()).data ?? []
  }

  async function inference(order, input) {
    await routerCall('/internal/credits', { order: order._id, owner: order.owner })
    const completion = await routerCall('/internal/completions', {
      order: order._id, id: 'market-' + order.redeemed, owner: order.owner,
      model: input.model, messages: [{ role: 'user', content: input.prompt.trim() }]
    })
    return { service: 'inference', model: completion.model, session: completion.common_router?.session,
      text: completion.choices?.[0]?.message?.content }
  }

  function computeInput(input) {
    if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 850) fail('Enter a short workload input.', 400)
    if (input.operation === 'sha256') return { operation: 'sha256', input: input.prompt.trim() }
    if (input.operation === 'statistics') {
      const values = input.prompt.split(/[,\s]+/).filter(Boolean).map(Number)
      if (values.length < 2 || values.length > 100 || values.some(value => !Number.isFinite(value) || Math.abs(value) > 1e8)) {
        fail('Provide 2 to 100 small finite numbers separated by commas.', 400)
      }
      return { operation: 'statistics', input: values }
    }
    fail('Choose an available Common OS workload.', 400)
  }

  async function compute(order, input) {
    const job = computeInput(input)
    return withMarketLock(store, 'common-os-pilot:' + env.COMMONS_COMPUTE_AGENT_ID, 'The compute worker is serving another order.', async () => {
      const dailyLimit = Number(env.COMMONS_COMPUTE_DAILY_LIMIT || 24)
      const today = 'common-os:' + new Date().toISOString().slice(0, 10)
      await store.commerceBudgets.updateOne({ _id: today }, { $setOnInsert: { uses: 0, expires: new Date(Date.now() + 48 * 3600000) } }, { upsert: true })
      if (!await store.commerceBudgets.exists({ _id: today, uses: { $lt: dailyLimit } })) {
        fail('Daily compute capacity is full. Your minute is still available.', 429)
      }
      const request = personal.client(auth)
      const started = Date.now()
      let runtime = (await request(computeBase)).find(item => item.externalAgentId === env.COMMONS_COMPUTE_AGENT_ID)
      if (!runtime || !['running', 'provisioning', 'starting', 'idle'].includes(runtime.status)) {
        runtime = await request(computeBase, {
          agentCommonsId: env.COMMONS_COMPUTE_AGENT_ID, name: 'Common OS Market compute worker',
          resourceProfile: 'starter', idleTtlMinutes: 3,
          policy: { allowTerminal: true, allowBrowser: false, allowFilesystem: false, networkAccess: 'restricted' }
        })
      }
      const runtimeId = runtime?._id
      if (typeof runtimeId !== 'string' || !/^agt_[a-z0-9]+$/.test(runtimeId)) fail('Common OS did not provision the compute worker.', 503)
      try {
        const path = computeBase + '/' + runtimeId
        while (!['running', 'idle'].includes(runtime.status) && Date.now() - started < 22000) {
          await wait(1500)
          runtime = await request(path)
        }
        if (!['running', 'idle'].includes(runtime.status)) fail('The Common OS computer is starting. Your minute is still available.', 409)
        await store.commerceBudgets.updateOne({ _id: today, uses: { $lt: dailyLimit } }, { $inc: { uses: 1 } })
        const result = await request(path + '/workloads', job)
        if (result.computerId !== runtimeId || typeof result.stdout !== 'string' || !result.id) fail('Common OS did not return the workload result.', 503)
        return { service: 'compute', operation: input.operation, computer: runtimeId,
          job: result.id, elapsedMs: result.elapsedMs, text: result.stdout }
      } finally {
        if (['running', 'idle'].includes(runtime.status)) await request(computeBase + '/' + runtimeId, { desiredState: 'stopped' }, 'PATCH').catch(() => {})
      }
    })
  }

  async function deliver(order, input) {
    if (order.product === 'inference') {
      if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 1600 || typeof input.model !== 'string') {
        fail('Choose a model and enter a prompt of up to 1,600 characters.', 400)
      }
      return inference(order, input)
    }
    return compute(order, input)
  }

  async function routerKey(order) {
    return routerCall('/internal/keys', { owner: order.owner, order: order._id })
  }

  async function routerBalances(owner) {
    return (await routerCall('/internal/balances', { owner })).balances
  }

  return { deliver, models, routerKey, routerBalances }
}
