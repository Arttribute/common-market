import assert from 'node:assert/strict'
import test from 'node:test'
import { actionArgs } from '../src/actions.mjs'
import { createAgents } from '../src/agents.mjs'
import { assessOffer, evaluateOffers, recommendOffer } from '../src/policy.mjs'

const supplier = '0x1000000000000000000000000000000000000000'
const round = {
  minimumMembers: 2,
  incumbent: supplier,
  members: Array.from({ length: 2 }, () => ({
    deposit: '1000000000000000000', packs: 3, maxPrice: 80, maxLatencyMs: 250, allowDataRetention: false
  }))
}
const offer = {
  id: 'offer', supplier, supplierActive: true, price: 60,
  minPacks: 5, maxPacks: 7, latencyMs: 180, retainsData: false
}

test('escrow uses integer price ticks and rejects out-of-range terms', () => {
  const result = actionArgs('commit', { packs: 3, price: 21, latency: 200, retention: false }, 1n)
  assert.equal(result.value, 630000000000000000n)
  assert.throws(() => actionArgs('commit', { packs: 3, price: 0.21, latency: 200, retention: false }, 1n))
})

test('a model approval cannot override an overpricing, identity or strike check', async () => {
  const decisions = { async run() { return { approve: true, reason: 'model approval' } } }
  const reviewed = await evaluateOffers({ round: { ...round, offers: [offer] }, agents: decisions, referencePrice: 50 })
  assert.equal(reviewed[0].matchingMembers, 2)
  assert.equal(reviewed[0].approved, false)
  assert.match(reviewed[0].issue, /ceiling/)
  assert.match(assessOffer({ ...round, strikeActive: true }, offer, 80).issue, /suspended/)
  assert.match(assessOffer(round, offer, 80, { verified: false }, true).issue, /ENS/)
  assert.equal(await recommendOffer(reviewed, decisions), null)
})

test('Agent Commons uses the authenticated A2A task route and refuses an unrelated endpoint', async () => {
  const env = { AGENT_MODE: 'commons', AGENT_COMMONS_URL: 'https://commons.example', AGENT_COMMONS_API_KEY: 'scoped',
    COMMONS_SUPPLIER_AGENT_ID: 'supplier-1' }
  const agents = createAgents(env, async (url, request) => {
    assert.equal(url.href, 'https://commons.example/v1/a2a/supplier-1')
    assert.equal(request.headers.authorization, 'Bearer scoped')
    assert.equal(request.redirect, 'error')
    const message = JSON.parse(request.body)
    assert.equal(message.method, 'tasks/send')
    return Response.json({ id: message.id, result: {
      id: message.id, status: { state: 'completed', message: { parts: [{ type: 'text', text: '{"price":5}' }] } }
    } })
  })
  assert.equal((await agents.run({ role: 'supplier', task: 'quote', input: {} })).price, 5)
  await assert.rejects(agents.run({ role: 'supplier', task: 'quote', input: {}, endpoint: 'https://other.example/' }), /ENS/)
})
