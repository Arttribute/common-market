import assert from 'node:assert/strict'
import test from 'node:test'
import { createPersonalAgents, marketSchedule } from '../src/personal-agents.mjs'

const authorization = 'Bearer csk_test_project_key_valid_only_in_tests'
const market = { address: '0x0000000000000000000000000000000000000123', title: 'AI inference collective',
  pack: 'Inference pack', account: { wallet: 'PRIVATE_ACCOUNT' }, round: { phase: 1,
    deadline: 1000n, fundedMembers: 0, minimumMembers: 2, totalPacks: 0n, offers: [] } }

function fixture() {
  const requests = []
  const tasks = []
  const sessions = []
  const locks = new Map()
  const store = {
    signerLocks: {
      findOneAndUpdate: ({ _id }) => ({ lean: async () => locks.get(_id) }),
      create: async record => locks.set(record._id, record),
      deleteOne: async ({ _id }) => locks.delete(_id)
    }
  }
  const api = createPersonalAgents({ env: {}, chainId: 296, store, fetcher: async (url, options) => {
    assert.equal(url.origin, 'https://api.agentcommons.io')
    assert.equal(options.headers.authorization, authorization)
    assert.equal(options.redirect, 'error')
    const body = options.body ? JSON.parse(options.body) : null
    requests.push({ path: url.pathname, method: options.method, body })
    switch (url.pathname) {
      case '/v1/agents':
        return Response.json({ data: [{ agentId: 'my-agent', name: 'Scout', privateConfig: 'secret' }] })
      case '/v1/agents/my-agent/tools':
        return Response.json({ data: [{ id: 'assigned-reader', isEnabled: true, tool: { name: 'Web reader' } },
          { id: 'assigned-admin', isEnabled: false, tool: { name: 'Admin' } }] })
      case '/v1/agents/tools/assigned-reader':
        return Response.json({ data: { isEnabled: body.isEnabled } })
      case '/v1/knowledge':
        return Response.json({ data: [{ spaceId: 'research', name: 'Buyer research', providerConfig: 'secret' }] })
      case '/v1/knowledge/research':
        return Response.json({ data: { spaceId: 'research' } })
      case '/v1/oauth/connections':
        return Response.json({ connections: [{ status: 'active', providerDisplayName: 'Google Drive', accessToken: 'secret' }] })
      case '/v1/wallets/agent/my-agent':
        return Response.json([{ isActive: false, chainId: 296, address: '0x0000000000000000000000000000000000000100' },
          { isActive: true, chainId: 296, address: market.address }])
      case '/v1/agents/run':
        return Response.json({ content: 'The round is open for commitments.', sessionId: 'brief-session' })
      case '/v1/sessions/agent/my-agent':
        return Response.json({ data: sessions })
      case '/v1/sessions': {
        const session = { ...body, sessionId: 'check-session' }
        sessions.push(session)
        return Response.json({ data: session })
      }
      case '/v1/tasks': {
        if (!body) return Response.json({ data: tasks })
        const operation = { ...body, taskId: 'check-task', status: 'pending' }
        tasks.push(operation)
        return Response.json({ data: operation })
      }
      default:
        throw new Error('Unexpected Agent Commons route ' + url.pathname)
    }
  } })
  return { api, requests, tasks, sessions }
}

test('workspace keys select real agents and expose only tool, knowledge, connector and wallet summaries', async () => {
  const { api, requests } = fixture()
  await assert.rejects(api.list('Bearer unsupported'), /project key/)
  assert.equal(requests.length, 0)
  assert.deepEqual(await api.list(authorization), [{ id: 'my-agent', name: 'Scout' }])
  await assert.rejects(api.inspect(authorization, 'another-agent'), /outside this workspace/)
  const details = await api.inspect(authorization, 'my-agent')
  assert.deepEqual(details, {
    agent: { id: 'my-agent', name: 'Scout' }, tools: ['Web reader'], apps: ['Google Drive'],
    toolLinks: [{ id: 'assigned-reader', name: 'Web reader', enabled: true }, { id: 'assigned-admin', name: 'Admin', enabled: false }],
    knowledge: [{ id: 'research', name: 'Buyer research' }], wallet: market.address, tasks: []
  })
  await assert.rejects(api.toggleTool(authorization, 'my-agent', 'someone-elses-tool', true), /outside the selected agent/)
  await api.toggleTool(authorization, 'my-agent', 'assigned-reader', false)
  assert.deepEqual(requests.at(-1), { path: '/v1/agents/tools/assigned-reader', method: 'PATCH', body: { isEnabled: false } })
})

test('the personal briefing uses public market data and the owner-selected knowledge scope', async () => {
  const { api, requests } = fixture()
  await api.brief(authorization, 'my-agent', async () => market, 'HBAR')
  const firstRun = requests.at(-1).body
  assert.equal(firstRun.knowledgeMode, 'off')
  assert.ok(!firstRun.messages[0].content.includes('PRIVATE_ACCOUNT'))
  await api.brief(authorization, 'my-agent', async () => market, 'HBAR', { knowledgeId: 'research' })
  assert.deepEqual(requests.at(-1).body.knowledgeSpaceIds, ['research'])
  await assert.rejects(api.brief(authorization, 'my-agent', async () => market, 'HBAR', { quote: 'retired' }), /unavailable/)
})

test('the transport distinguishes busy run slots from a request rate window', async () => {
  const replies = [
    { code: 'concurrency_limit', message: 'Your plan allows 2 concurrent agent run(s).' },
    { statusCode: 429, retryAfter: 23, message: 'Rate limit exceeded.' }
  ]
  const agents = createPersonalAgents({ env: {}, chainId: 296, store: {},
    fetcher: async () => Response.json(replies.shift(), { status: 429 }) })
  const run = () => agents.run(authorization, 'my-agent', [{ role: 'user', content: 'Hello' }])
  await assert.rejects(run(), error => error.statusCode === 429 && error.reason === 'concurrency' && error.retryAfterMs === 5000)
  await assert.rejects(run(), error => error.statusCode === 429 && error.reason === 'rate-limit' && error.retryAfterMs === 23000)
})

test('saved preferences can be read and removed outside the native importance-ranked list', async () => {
  const preference = { agentId: 'my-agent', memoryId: 'market-memory', content: 'I prefer small compute batches.', tags: ['common-market-preference'] }
  const unrelated = { agentId: 'my-agent', memoryId: 'other-memory', content: 'Project history.', tags: ['project'] }
  const removed = []
  const agents = createPersonalAgents({ env: {}, chainId: 296, store: {}, fetcher: async (url, options) => {
    if (url.pathname === '/v1/memory/agents/my-agent') return Response.json({ data: [unrelated] })
    if (url.pathname === '/v1/memory/other-memory') return Response.json({ data: unrelated })
    if (url.pathname !== '/v1/memory/market-memory' || removed.length) return new Response(null, { status: 404 })
    if (options.method !== 'DELETE') return Response.json({ data: preference })
    removed.push(preference.memoryId)
    return new Response(null, { status: 204 })
  } })
  const references = ['market-memory', 'missing-memory', 'other-memory']
  assert.deepEqual(await agents.marketMemories(authorization, 'my-agent', references), [{ id: 'market-memory', content: preference.content }])
  await assert.rejects(agents.forgetMarketMemory(authorization, 'my-agent', 'other-memory'), { statusCode: 404 })
  await agents.forgetMarketMemory(authorization, 'my-agent', 'market-memory')
  assert.deepEqual(removed, ['market-memory'])
  assert.deepEqual(await agents.marketMemories(authorization, 'my-agent', references), [])
})

test('check-ins use bounded recurrence and reuse the existing native schedule on retry', async () => {
  const { api, tasks, sessions } = fixture()
  assert.equal(marketSchedule('weekdays', '06:20'), '20 6 * * 1-5')
  assert.throws(() => marketSchedule('__proto__', '06:20'), /frequency/)
  assert.throws(() => marketSchedule('daily', '25:00'), /frequency/)
  const first = await api.schedule(authorization, 'my-agent', market, { cadence: 'daily', time: '06:20' })
  assert.equal(first.cron, '20 6 * * *')
  assert.deepEqual(await api.schedule(authorization, 'my-agent', market, { cadence: 'daily', time: '06:20' }), first)
  assert.equal(tasks.length, 1)
  assert.equal(sessions.length, 1)
  assert.ok(tasks[0].description.includes('/api/markets/' + market.address))
  assert.ok(tasks[0].description.includes('Do not submit bids, move funds'))
})
