import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createAgentDesk } from '../src/agent-desk.mjs'
import { marketCommand, purchaseDraft } from '../src/market-agent-tools.mjs'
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
        async stream(auth, requestedAgent, messages, options, onEvent) {
          assert.equal(auth, authorization)
          assert.equal(requestedAgent, agent)
          if (++runs === 1) throw Object.assign(new Error('Run slots in use'), {
            statusCode: 429, retryAfterMs: 15000, reason: 'concurrency'
          })
          assert.equal(messages.at(-1).content, 'Use my purchased unit.')
          assert.ok(options.tools.some(tool => tool.name === 'queue_paid_work'))
          const order = 'a'.repeat(32)
          const requestId = randomUUID()
          const submit = async (request, result) => {
            assert.equal(request, requestId)
            assert.deepEqual(result, { order, status: 'queued' })
          }
          const event = { type: 'cli_tool_request', requestId, tool: 'queue_paid_work', args: { order } }
          await onEvent(event, submit)
          await onEvent(event, submit)
          const inProgress = await desk.progress(actor.id, agent, turnId)
          assert.equal(inProgress.pending.tools[0].status, 'done')
          assert.equal((await desk.progress('owner-two', agent, turnId)).pending, null)
          return { text: JSON.stringify({ order, status: 'queued' }), session: 'run-session' }
        }
      },
      commerce: {
        context: async owner => {
          assert.equal(owner.id, actor.id)
          return { products: [], mandates: [], orders: [{ id: 'a'.repeat(32), state: 'paid', remaining: 1, amount: 40000 }] }
        },
        async queueWork(owner, proposal) {
          assert.equal(owner.id, actor.id)
          assert.equal(proposal.order, 'a'.repeat(32))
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
    assert.equal(completed.messages[1].queued, 'a'.repeat(32))
    assert.equal(completed.messages[1].text, 'Workload queued from your paid order.')
    assert.equal((await desk.open(actor.id, agent, authorization)).messages.length, 2)
    assert.equal(runs, 2)
    assert.equal(work, 1)
  } finally {
    await store.close()
    await mongo.stop()
  }
})

const router = { id: 'inference', name: 'CommonRouter', unit: 'model credit', listPrice: 40000, maxQuantity: 12 }

test('an explicit purchase vote preserves the collective and leaves spending uncommitted', () => {
  const collective = randomUUID()
  const world = { collective }
  const description = 'Compare the terms for six compute minutes.'
  const command = 'Open a purchase vote titled “Compute for the group” for Common OS. Description: ' + description
  assert.deepEqual(marketCommand(command, [], null, world), { tool: 'propose_collective_decision', immediate: true,
    args: { collective, kind: 'purchase', title: 'Compute for the group', service: 'compute', description } })
  assert.equal(marketCommand(command, [], null, {}), null)
  assert.equal(marketCommand('Do not ' + command, [], null, world), null)
})

test('delegated quantity uses live limits and never exceeds a decimal USDC budget', () => {
  assert.deepEqual(purchaseDraft(router, 22000, { budget: '2' }), {
    service: 'inference', supplier: 'CommonRouter', unit: 'model credit', quantity: 12, ceiling: 40000,
    budget: 2000000, assumedBudget: false, instruction: ''
  })
  assert.equal(purchaseDraft(router, 22000, {}).quantity, 2)
  assert.equal(purchaseDraft(router, 22000, { budget: '0.075', quantity: 3 }).ceiling, 25000)
  assert.equal(purchaseDraft(router, 22000, { budget: '0.051' }).quantity, 1)
  assert.match(purchaseDraft(router, 22000, { budget: '2', quantity: 50 }).error, /between 1 and 12/)
  assert.match(purchaseDraft(router, 22000, { budget: '0.011' }).error, /price range/)
})

test('chat persists a real destination and a reviewable draft with a stable reference', async () => {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' } })
  const store = await connectStore({ uri: mongo.getUri(), dbName: 'agent_desk_actions_test' })
  try {
    const responses = [{ tool: 'visit_place', args: { place: '__proto__' } }]
    const desk = createAgentDesk({ store, group: 'market-test',
      fail: (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) },
      personal: { client: () => ({}), selectAgent: async () => ({ id: 'agent', name: 'Scout' }),
        run: async () => ({ text: JSON.stringify({ reply: 'Doing that now.', actions: [responses.shift()] }) }) },
      commerce: { context: async () => ({ products: [router], mandates: [], orders: [] }), purchaseFloor: () => 22000 }
    })
    const send = text => desk.chat('owner', 'agent', 'test-key', { text }, null)
    const walked = await send('Walk to the supplier quater')
    assert.equal(walked.location, 'market')
    assert.deepEqual(walked.messages[1].tools[0].scene, { kind: 'walk', from: 'home', to: 'market' })
    const drafted = await send('Draft the right amount of CommonRouter credits for 2 USDC')
    assert.equal(drafted.messages[1].proposal.quantity, 12)
    assert.equal(drafted.messages[1].proposal.ceiling, 40000)
    assert.match(drafted.messages[1].text, /0\.48 USDC/)
    const review = await send('Show me that proposal')
    assert.deepEqual(review.messages[1].tools[0].refs, [{ kind: 'proposal', id: drafted.messages[1].turn, label: 'Review proposal' }])
    const unknown = await send('Walk to an unavailable landmark')
    assert.equal(unknown.messages[1].tools[0].status, 'failed')
    assert.equal(responses.length, 0)
    assert.equal((await desk.open('owner', 'agent', 'test-key')).location, 'market')
    const newChat = await desk.newConversation('owner', 'agent', 'test-key')
    assert.notEqual(newChat.id, 'default')
    assert.deepEqual((await desk.open('owner', 'agent', 'test-key', newChat.id)).messages, [])
    assert.equal((await desk.open('owner', 'agent', 'test-key', newChat.id)).location, 'market')
    const onboarding = await desk.chat('owner', 'agent', 'auth', { conversation: newChat.id,
      text: 'Prepare a buying proposal for CommonRouter with a maximum budget of 0.150000 USDC.' }, { id: 'owner', link: 'connected' })
    assert.equal(onboarding.messages[1].proposal.budget, 150000)
    assert.equal(onboarding.messages[1].proposal.quantity, 3)
    assert.equal((await desk.conversations('owner', 'agent', 'test-key')).length, 2)
    assert.equal((await desk.editConversation('owner', 'agent', 'test-key', newChat.id, { title: 'Research first' })).title, 'Research first')
    assert.equal((await desk.editConversation('owner', 'agent', 'test-key', newChat.id, { archived: true })).archived, true)
    await assert.rejects(desk.open('owner-two', 'agent', 'test-key', newChat.id), { statusCode: 404 })
  } finally {
    await store.close()
    await mongo.stop()
  }
})
