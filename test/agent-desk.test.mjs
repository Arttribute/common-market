import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createAgentDesk } from '../src/agent-desk.mjs'
import { connectStore } from '../src/store.mjs'

test('an admitted chat waits for model capacity and completes once under the linked account', async () => {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' } })
  const store = await connectStore({ uri: mongo.getUri(), dbName: 'agent_desk_retry_test' })
  try {
    let runs = 0
    let work = 0
    const actor = { id: 'owner-one', link: 'linked-account' }
    const agent = 'buyer-agent'
    const authorization = 'Bearer linked-test-authorization'
    const turnId = randomUUID()
    const desk = createAgentDesk({
      store, group: 'market-test',
      fail: (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) },
      personal: {
        client: () => ({}),
        selectAgent: async () => ({ id: agent, name: 'Buyer' }),
        async run(auth, requestedAgent) {
          assert.equal(auth, authorization)
          assert.equal(requestedAgent, agent)
          if (++runs === 1) throw Object.assign(new Error('Run slots in use'), {
            statusCode: 429, retryAfterMs: 15000, reason: 'concurrency'
          })
          return {
            text: JSON.stringify({ reply: 'I queued the paid workload.', work: { order: 'paid-order' } }),
            session: 'run-session'
          }
        }
      },
      commerce: {
        context: async owner => {
          assert.equal(owner.id, actor.id)
          return { products: [], mandates: [], orders: [] }
        },
        async queueWork(owner, proposal) {
          assert.equal(owner.id, actor.id)
          assert.equal(proposal.order, 'paid-order')
          work++
          return proposal.order
        }
      }
    })
    const message = { turnId, text: 'Use my purchased unit.', usePaid: true }
    const queued = await desk.chat(actor.id, agent, authorization, message, actor)
    assert.equal(queued.pending.state, 'queued')
    assert.equal(queued.pending.reason, 'concurrency')
    assert.equal(queued.pending.text, message.text)
    assert.equal(queued.pending.link, undefined)
    assert.ok(new Date(queued.pending.retryAt) > Date.now() + 10000)
    assert.deepEqual(queued.messages, [])
    assert.equal(work, 0)

    const replay = await desk.chat(actor.id, agent, authorization, message, actor)
    assert.equal(replay.pending.id, turnId)
    await assert.rejects(desk.chat(actor.id, agent, authorization,
      { turnId: randomUUID(), text: 'A second draft from another tab' }, actor), { statusCode: 409 })
    assert.equal((await desk.resume(actor.id, agent, authorization, actor, turnId)).pending.state, 'queued')
    assert.equal(await desk.advance(() => assert.fail('The retry is not due.')), false)
    const unrelated = await desk.resume('owner-two', agent, authorization, { id: 'owner-two' }, turnId)
    assert.deepEqual(unrelated, { messages: [], pending: null })
    assert.equal(runs, 1)

    await store.agentDesks.updateOne({ owner: actor.id }, { $set: { 'pending.retryAt': new Date(0) } })
    assert.equal(await desk.advance(async link => {
      assert.equal(link, actor.link)
      return authorization
    }), true)
    const completed = await desk.resume(actor.id, agent, authorization, actor, turnId)
    assert.equal(completed.pending, null)
    assert.deepEqual(completed.messages.map(item => item.role), ['user', 'assistant'])
    assert.equal(completed.messages[1].queued, 'paid-order')
    assert.equal((await desk.open(actor.id, agent, authorization)).messages.length, 2)
    assert.equal(runs, 2)
    assert.equal(work, 1)
  } finally {
    await store.close()
    await mongo.stop()
  }
})
