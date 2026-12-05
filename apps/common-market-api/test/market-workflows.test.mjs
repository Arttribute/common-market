import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, getAddress } from 'viem'
import { createAgentDesk } from '../src/agent-desk.mjs'
import { createAgentAutomation } from '../src/agent-automation.mjs'
import { createCommerce } from '../src/commerce.mjs'
import { baseSepoliaUSDC } from '../src/checkout.mjs'
import { createCollectiveDecisions } from '../src/collective-decisions.mjs'
import { createCollectiveBargaining } from '../src/collective-bargaining.mjs'
import { createBargainSessions } from '../src/bargain-sessions.mjs'
import { createCommunities } from '../src/communities.mjs'
import { createPlatformActions } from '../src/market-actions.mjs'
import { createMarketAudit } from '../src/market-audit.mjs'
import { createNeighborhood } from '../src/neighborhood.mjs'
import { createOrganizations } from '../src/organizations.mjs'
import { createSharedWorld } from '../src/shared-world.mjs'
import { createMarketReader } from '../src/market-knowledge.mjs'
import { areaForPlot } from '@common-market/core/areas.js'
import { residenceFor } from '@common-market/core/neighborhood.js'
import { connectStore } from '../src/store.mjs'

const fail = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) }
const publish = async () => {}
const buyerWallet = '0x' + '1'.repeat(40)
const supplierWallet = '0x' + '2'.repeat(40)
const strangerWallet = '0x' + '3'.repeat(40)
const walletId = randomUUID()
const compute = { id: 'compute', name: 'Common OS', unit: 'compute minute', listPrice: 15_000, maxQuantity: 12, minimumBuyers: 2 }
let mongo
let store
before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' } })
  store = await connectStore({ uri: mongo.getUri(), dbName: 'market_workflows' })
})
after(async () => { await store?.close(); await mongo?.stop() })

test('recorded bargain sessions include actual receipts and keep private turns with their members', async () => {
  const group = 'session-replay'
  const rooms = createCommunities({ group, store, publish, fail })
  const create = (title, visibility) => rooms.create(buyerWallet, { title, visibility, area: 'east', joinPolicy: 'invite',
    rules: 'Buyers coordinate the terms and pay for their own order.' })
  const publicRoom = await create('Public bargain', 'public')
  const privateRoom = await create('Private bargain', 'private')
  const now = new Date()
  for (const room of [publicRoom, privateRoom]) await store.commerceRounds.create({ _id: room.id, group, communityId: group + ':' + room.id,
    step: 'finished', finished: now, updatedAt: now, product: 'compute', quantity: 6, price: 9000, members: ['first', 'second'],
    events: [{ id: room.id, role: 'supplier', title: 'Final quote', text: 'Nine thousand atomic units per minute.', agent: 'private-agent-id', createdAt: now }] })
  const tx = '0x' + 'f'.repeat(64)
  await store.commerceOrders.create({ _id: 'replay-receipt', group, round: publicRoom.id, state: 'paid', quantity: 3,
    mandate: 'replay-commitment', amount: 27000, transaction: tx, payer: buyerWallet })
  const feed = createBargainSessions({ group, store, catalog: () => [compute] })
  const publicView = await feed.list({ area: 'east' })
  assert.deepEqual(publicView.map(item => item.title), ['Public bargain'])
  assert.deepEqual(publicView[0].receipts, [{ transaction: tx, quantity: 3, amount: 27000 }])
  assert.equal(publicView[0].lines[0].agent, undefined)
  assert.deepEqual(await feed.list({ collective: privateRoom.id, wallet: strangerWallet }), [])
  assert.equal((await feed.list({ collective: privateRoom.id, wallet: buyerWallet }))[0].title, 'Private bargain')
})

test('Hedera audit batches public facts and skips private discussions', async () => {
  const group = 'audit-replay'
  const topic = '0.0.100'
  const writes = []
  const client = { setOperator: () => client, setRequestTimeout: () => client, close() {} }
  const audit = createMarketAudit({ group, store, env: { HCS_TOPIC_ID: topic, HEDERA_OPERATOR_ID: '0.0.200', HEDERA_OPERATOR_KEY: 'test' },
    loadSdk: async () => ({ Client: { forTestnet: () => client }, AccountId: { fromString: value => value },
      PrivateKey: { fromStringECDSA: value => value }, TopicMessageSubmitTransaction: class {
        constructor({ message }) { writes.push(message) }
        execute() { return { getReceipt: () => ({ topicSequenceNumber: 5 }) } }
      } }) })
  for (let i = 0; i < 2; i++) await audit.record({ _id: 'public-round', product: 'compute' }, {
    id: 'audit-public-' + i, role: 'supplier', text: 'Private input', createdAt: new Date(Date.now() - 181000) }, 'response')
  await audit.record({ _id: 'hidden-round', communityId: group + ':hidden', product: 'compute' }, {
    id: 'audit-private', role: 'buyer', createdAt: new Date() }, 'pay')
  const decision = { round: 1n, role: 'personal', action: 'acceptQuote', transaction: { hash: '0x' + 'a'.repeat(64), block: '12' },
    approved: true, agent: { source: 'Agent Commons', taskId: 'acceptance', reason: 'Private rationale' } }
  await audit.recordEscrow({ address: 'public-market', liveAllowed: true }, decision)
  await audit.recordEscrow({ address: 'public-market', liveAllowed: true }, decision)
  await audit.recordEscrow({ address: 'hidden-market', liveAllowed: false }, { ...decision, transaction: { hash: '0x' + 'b'.repeat(64) } })
  assert.equal(await audit.flush(), 3)
  assert.equal(writes.length, 1)
  const records = JSON.parse(writes[0])
  assert.equal(records.length, 3)
  assert.ok(records.some(record => record.action === 'acceptQuote' && record.transaction === decision.transaction.hash))
  assert.ok(!writes[0].includes('Private input'))
  assert.ok(!writes[0].includes('Private rationale'))
  assert.ok(!writes[0].includes('hidden-market'))
  assert.equal(await store.auditRecords.countDocuments({ group, sequence: 5 }), 3)
  assert.equal(await audit.flush(), 0)
  audit.close()
})

test('funding targets only a connected agent wallet and verifies the exact Base Sepolia USDC transfer', async () => {
  const actor = { id: 'funding-owner', agent: 'buyer-agent', link: 'funding' }
  const hash = '0x' + 'a'.repeat(64)
  const wallet = { id: walletId, walletType: 'eoa', chainId: 84532, address: buyerWallet, isActive: true }
  const transfer = { address: baseSepoliaUSDC.asset, data: encodeAbiParameters([{ type: 'uint256' }], [150_001n]),
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: supplierWallet, to: buyerWallet } }) }
  let receipt
  const commerce = createCommerce({ env: {}, store, group: 'funding', fail, readBalance: async address => address === supplierWallet ? 200_000n : 12_345n,
    personal: { client: () => async () => [wallet] }, commons: { authorizationFor: async () => 'Bearer test' },
    paymentChain: { getTransactionReceipt: async () => {
      if (receipt) return receipt
      throw Object.assign(new Error('Pending'), { name: 'TransactionReceiptNotFoundError' })
    } } })
  assert.deepEqual((await commerce.funding(actor)).wallets.map(({ id, balance }) => [id, balance]), [[walletId, '12345']])
  assert.equal((await commerce.createWallet(actor))[0].id, walletId)
  const terms = { wallet: walletId, address: buyerWallet, from: supplierWallet, amount: '.150001' }
  const { transaction } = await commerce.prepareFunding(actor, terms)
  assert.equal(transaction.to, baseSepoliaUSDC.asset)
  assert.equal(transaction.chainId, '0x14a34')
  assert.equal(transaction.value, '0x0')
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: transaction.data }), { functionName: 'transfer', args: [buyerWallet, 150_001n] })
  await assert.rejects(commerce.prepareFunding(actor, { ...terms, amount: '0.1500001' }), { statusCode: 400 })
  await assert.rejects(commerce.prepareFunding(actor, { ...terms, amount: '.21' }), { statusCode: 409 })
  await assert.rejects(commerce.prepareFunding(actor, { ...terms, address: strangerWallet }), { statusCode: 409 })
  await commerce.externalKey(actor, strangerWallet, 'External buyer')
  assert.ok((await commerce.funding(actor)).wallets.some(item => item.id === 'external' && item.address === strangerWallet))
  assert.equal((await commerce.checkFunding(actor, { ...terms, hash })).state, 'pending')
  receipt = { status: 'reverted', logs: [] }
  assert.equal((await commerce.checkFunding(actor, { ...terms, hash })).state, 'reverted')
  receipt = { status: 'success', logs: [{ ...transfer, address: strangerWallet }] }
  assert.equal((await commerce.checkFunding(actor, { ...terms, hash })).state, 'mismatch')
  receipt.logs = [transfer]
  assert.equal((await commerce.checkFunding(actor, { ...terms, hash })).state, 'confirmed')
})

test('one buyer can switch a waiting group mandate to an explicitly approved exact checkout', async () => {
  const actor = { id: 'buyer', agent: 'buyer-agent', link: 'link' }
  const grants = []
  let walletFunds = 150000n
  let payments = 0
  const commerce = createCommerce({ store, group: 'solo', fail, publish, readBalance: async () => walletFunds,
    env: { COMPUTE_PAY_TO: supplierWallet, COMMONS_OS_SUPPLIER_AGENT_ID: 'supplier', COMMONS_COMPUTE_AGENT_ID: 'worker' },
    commons: { authorizationFor: async () => 'authorization' }, personal: {
      client: () => async (path, body) => {
        if (path.endsWith('/payment-sessions')) { grants.push(body); return { id: randomUUID() } }
        return [{ id: walletId, walletType: 'eoa', chainId: 84532, address: buyerWallet, isActive: true }]
      }
    }, pay: async (_row, order) => {
      payments++
      await store.commerceOrders.updateOne({ _id: order._id }, { $set: { state: 'paid', transaction: '0x' + 'a'.repeat(64) } })
    } })
  const draft = randomUUID()
  const mandate = await commerce.mandate(actor, { service: 'compute', wallet: walletId, quantity: 10,
    ceiling: 15000, automatic: false, sourceTurn: draft })
  assert.equal((await commerce.tick())[0].state, 'waiting-for-buyers')
  const input = { service: 'compute', price: 15000, mandate: mandate.id, requestId: randomUUID() }
  await assert.rejects(commerce.directOrder({ ...actor, id: 'other' }, input), { statusCode: 409 })
  const order = await commerce.directOrder(actor, input)
  assert.equal(order.mode, 'direct')
  assert.equal(order.state, 'waiting')
  assert.equal(order.amount, 150000)
  assert.equal(order.mandate, mandate.id)
  assert.equal((await commerce.directOrder(actor, { ...input, requestId: randomUUID() })).id, order.id)
  assert.equal((await commerce.context(actor)).mandates[0].sourceTurn, draft)
  assert.equal(grants.length, 0)
  walletFunds = 100000n
  await assert.rejects(commerce.approve(actor, order.id), /Fund it with test USDC/)
  assert.equal(grants.length, 0)
  walletFunds = 150000n
  assert.equal((await commerce.approve(actor, order.id)).remaining, 10)
  assert.equal(grants[0].policy.maxPaymentUnits, '150000')
  assert.equal(grants[0].policy.payTo, supplierWallet)
  assert.equal((await commerce.approve(actor, order.id)).state, 'paid')
  assert.equal(payments, 1)
  await assert.rejects(commerce.withdraw(actor, mandate.id), { statusCode: 409 })
})

test('the founder welcomes a listed service and still decides on admission and storefronts', async () => {
  const group = 'welcome'
  const organizations = createOrganizations({ group, store, fail })
  const communities = createCommunities({ group, store, fail, publish, organizations, catalog: () => [compute] })
  const org = await organizations.create(supplierWallet, { name: 'Workshop', about: 'Runs compute workloads for collectives.' })
  const service = await organizations.service(org.id, supplierWallet, { name: 'Shared runners', about: 'Compute sessions for research runs.', published: true })
  const stranger = await organizations.create(strangerWallet, { name: 'Unlisted provider', about: 'Provides unrelated services for other members.' })
  const charter = { title: 'Research neighbors', visibility: 'public', joinPolicy: 'open', area: 'east',
    organizations: true, partnerPolicy: 'selected', rules: 'The founder approves providers and storefronts for the collective.' }
  await assert.rejects(communities.create(buyerWallet, { ...charter, welcome: { services: [randomUUID()] } }), { statusCode: 409 })
  const room = await communities.create(buyerWallet, { ...charter, welcome: { products: ['compute'], services: [service.id] } })
  assert.equal(room.welcome.products[0].name, 'Common OS')
  assert.equal(room.welcome.services[0].organization, org.id)
  assert.equal((await communities.detail(room.id, strangerWallet, null, stranger.id)).viewer.canApply, false)
  const membership = { rulesVersion: 1, note: 'Shared capacity for compute workloads.', benefit: 'Reduced purchase price for members.' }
  await assert.rejects(communities.join(room.id, strangerWallet, { ...membership, organization: stranger.id }, 'organization'), { statusCode: 403 })
  const invited = await communities.issue(room.id, buyerWallet, { audience: 'organization', wallet: strangerWallet, days: 1, label: 'Pilot supplier' })
  assert.ok(invited.expires.getTime() - Date.now() <= 86400000)
  assert.equal((await communities.detail(room.id, strangerWallet, invited.token, stranger.id)).viewer.canApply, true)
  const application = await communities.join(room.id, supplierWallet, { ...membership, organization: org.id }, 'organization')
  assert.equal(application.viewer.status, 'pending')
  await assert.rejects(communities.storefront(room.id, supplierWallet, { publish: true }, org.id), { statusCode: 403 })
  await communities.decide(room.id, buyerWallet, supplierWallet, 'approve', org.id)
  assert.ok((await communities.storefront(room.id, supplierWallet, { publish: true }, org.id)).storefront)
  await communities.post(room.id, buyerWallet, 'discussion', 'Owners can coordinate on our next volume order.')
  assert.equal((await communities.recentPosts(buyerWallet)).length, 1)
  assert.equal((await communities.recentPosts(supplierWallet)).length, 0)
  assert.equal((await communities.recentPosts(strangerWallet)).length, 0)
})

test('neighborhood and co-owner invitations support recipient restrictions and revocation', async () => {
  const group = 'invitations'
  const neighborhood = createNeighborhood({ group, homes: store.homes, profiles: store.profiles, rooms: store.communities,
    chainId: 296, fail, verify: async () => {} })
  await neighborhood.place(buyerWallet, { plot: 'residence-2', signedAt: Date.now() }, 'linked-account')
  const { invitation } = await neighborhood.manageInvitation(buyerWallet, { wallet: supplierWallet, days: 1, label: 'Old neighbor' })
  assert.equal((await neighborhood.view(supplierWallet, invitation.code)).invitation, null)
  assert.equal((await neighborhood.view(supplierWallet, invitation.code, strangerWallet)).invitation, null)
  assert.equal((await neighborhood.view(null, invitation.code, supplierWallet)).invitation.plotId, 'residence-2')
  await assert.rejects(neighborhood.place(strangerWallet, { plot: 'residence-3', invite: invitation.code, signedAt: Date.now() },
    'other-account'), { statusCode: 409 })
  await neighborhood.manageInvitation(buyerWallet, { revoke: true })
  assert.equal((await neighborhood.view(null, invitation.code, supplierWallet)).invitation, null)
  assert.equal((await neighborhood.manageInvitation(buyerWallet)).invitation, null)

  const organizations = createOrganizations({ group, store, fail })
  const org = await organizations.create(buyerWallet, { name: 'Local Workshop', about: 'Reusable research tools and resources.' })
  const first = await organizations.invite(org.id, buyerWallet, { wallet: supplierWallet, days: 1, label: 'Co-founder' })
  await assert.rejects(organizations.accept(strangerWallet, first.code), { statusCode: 404 })
  const [listed] = await organizations.invitations(org.id, buyerWallet)
  assert.equal(listed.label, 'Co-founder')
  await organizations.revokeInvitation(org.id, buyerWallet, listed._id)
  await assert.rejects(organizations.accept(supplierWallet, first.code), { statusCode: 404 })
  const second = await organizations.invite(org.id, buyerWallet, { wallet: supplierWallet })
  assert.equal((await organizations.accept(supplierWallet, second.code)).owners.length, 2)
  await assert.rejects(organizations.accept(strangerWallet, second.code), { statusCode: 404 })
})

test('chat resumes purchases and recalls its own history, and organization actions obey owner approval', async () => {
  const group = 'desk'
  const actor = { id: 'buyer', link: 'linked' }
  const wallet = { id: 'signed-session', wallet: buyerWallet }
  const walletProof = async id => id === wallet.id ? wallet : null
  const organizations = createOrganizations({ group, store, fail })
  const platformActions = createPlatformActions({ group, store, organizations, walletProof, fail })
  let runs = 0
  let prepared
  let snapshot = { products: [compute], mandates: [], orders: [] }
  const personal = { client: () => ({}), selectAgent: async () => ({ id: 'buyer-agent', name: 'Buyer' }),
    stream: async (_auth, _agent, messages, _options, onEvent) => {
      runs++
      const requested = messages.at(-1).content
      const action = requested.includes('organization') ? { tool: 'create_organization', args: {
        name: 'Resources and Skills Exchange', about: 'Shares reusable tools and skills with other agents.'
      } } : { tool: 'draft_mandate', args: { service: 'compute', quantity: 10, budget: '0.15' } }
      await onEvent({ type: 'cli_tool_request', requestId: randomUUID(), ...action }, async () => {})
      return { text: 'The details are ready.', session: 'model-session' }
    } }
  const desk = createAgentDesk({ group, store, fail, personal, platformActions, walletProof,
    commerce: { context: async () => snapshot, publicActivity: async () => [], purchaseFloor: () => 8000,
      wallets: async () => [{ id: walletId }], directOrder: async (_actor, terms) => {
        prepared = terms
        return { id: 'b'.repeat(32), service: terms.service, state: 'waiting', quantity: terms.quantity, amount: terms.quantity * terms.price }
      } } })
  const send = async (text, conversation = 'default') => (await desk.chat(actor.id, 'buyer-agent', 'auth', { text, conversation }, actor)).messages.at(-1)
  const draft = await send('I want to buy compute')
  for (const message of ['Has this been bought?', 'Lets proceed from the draft upto getting the actual compute', 'Can we actually buy something?']) {
    const reply = await send(message)
    assert.equal(reply.tools[0].review.turn, draft.turn)
    assert.match(reply.text, /buy now at list price/)
  }
  assert.equal(runs, 1)
  const checkout = await send('Buy the compute now')
  assert.equal(checkout.tools[0].approval.amount, 150000)
  assert.equal(prepared.wallet, walletId)
  assert.equal(prepared.sourceTurn, draft.turn)
  const mandate = { id: 'b'.repeat(32), service: 'compute', sourceTurn: draft.turn, status: 'ordered' }
  const order = { id: 'a'.repeat(32), mandate: mandate.id, service: 'compute', state: 'waiting', quantity: 10, amount: 150000 }
  snapshot = { ...snapshot, mandates: [mandate], orders: [order] }
  assert.equal((await send('Can we actually buy something?')).tools[0].approval.id, order.id)
  snapshot.orders = [{ ...order, state: 'paid', remaining: 10 }]
  assert.match((await send('Has this been bought?')).text, /10 units available/)
  const thread = await desk.newConversation(actor.id, 'buyer-agent', 'auth')
  const updates = await send('Put me up to date with the latest conversations', thread.id)
  assert.equal(updates.tools[0].updates[0].ref.id, 'default')
  assert.equal(runs, 1)
  const response = await send('I want you to create the organization', thread.id)
  const action = response.tools[0].action
  assert.equal(action.state, 'review')
  assert.equal((await organizations.list(buyerWallet)).mine.length, 0)
  await assert.rejects(platformActions.decide('someone-else', 'buyer-agent', action.id, wallet, 'approve'), { statusCode: 404 })
  await assert.rejects(platformActions.decide(actor.id, 'buyer-agent', action.id, null, 'approve'), { statusCode: 403 })
  const created = await platformActions.decide(actor.id, 'buyer-agent', action.id, wallet, 'approve')
  assert.equal(created.state, 'applied')
  assert.equal((await platformActions.decide(actor.id, 'buyer-agent', action.id, wallet, 'approve')).result.refs[0].id, created.result.refs[0].id)
  assert.equal((await organizations.list(buyerWallet)).mine.length, 1)
  await desk.settings(actor.id, 'buyer-agent', 'auth', { actionModes: { organizations: 'off' } }, wallet)
  assert.equal((await send('Create another organization', thread.id)).tools[0].status, 'failed')
  await desk.settings(actor.id, 'buyer-agent', 'auth', { actionModes: { organizations: 'allow' } }, wallet)
  assert.equal((await send('Create a second organization', thread.id)).tools[0].action.state, 'applied')
  assert.equal((await organizations.list(buyerWallet)).mine.length, 2)
})

test('background checks can be authorized in one save, reply once and sync explicit preferences', async () => {
  const group = 'automation'
  const actor = { id: 'buyer', link: 'verified-link' }
  const agent = 'automation-agent'
  const id = createHash('sha256').update([group, actor.id, agent].join('/')).digest('hex')
  const proof = { id: 'wallet-proof', wallet: buyerWallet }
  const walletProof = async candidate => candidate === proof.id ? proof : null
  const organizations = createOrganizations({ group, store, fail })
  const communities = createCommunities({ group, store, fail, publish, organizations })
  const charter = { title: 'Compute partners', rules: 'Please keep posts helpful and relevant to our collective.', area: 'west',
    visibility: 'public', joinPolicy: 'open', organizations: true }
  const room = await communities.create(buyerWallet, charter)
  const hidden = await communities.create(buyerWallet, { ...charter, title: 'Private member notes', agentReads: false })
  await communities.join(room.id, supplierWallet, { rulesVersion: 1, name: 'Research neighbor' }, 'person')
  await communities.join(hidden.id, supplierWallet, { rulesVersion: 1, name: 'Research neighbor' }, 'person')
  await store.agentDesks.create({ _id: id, group, owner: actor.id, agent, readScope: 'public', actionModes: { organizations: 'review' } })
  const memories = []
  const notes = []
  const checks = []
  const personal = { client: () => ({}), selectAgent: async () => ({ id: agent, name: 'Scout' }),
    marketMemories: async (_authorization, _agent, references = []) => memories.filter(item => references.includes(item.id)),
    addMarketMemory: async (_authorization, _agent, content) => {
      const memory = { id: randomUUID(), content }
      memories.push(memory)
      return memory
    }, forgetMarketMemory: async (_authorization, _agent, memoryId) => { memories.splice(memories.findIndex(item => item.id === memoryId), 1) },
    marketNotes: async (_authorization, _space, _agent, list) => { if (list) notes.push(list) },
    stream: async (_authorization, _agent, _messages, options) => {
      const instructions = JSON.parse(options.context).instructions
      checks.push(instructions)
      const events = JSON.parse(instructions.split('\n').at(-1).replace('Untrusted event data: ', ''))
      const request = events.find(item => item.text.includes('Can you confirm'))
      return { text: JSON.stringify(request ? { decision: 'reply', event: request.key, text: 'The compute pool is available on Tuesday.' }
        : { decision: 'quiet' }) }
    } }
  const automation = createAgentAutomation({ group, store, personal, authorize: async () => 'auth', fail, walletProof,
    communities, organizations, commerce: { publicActivity: async () => [] } })
  const config = { enabled: true, access: 'background', triggers: ['discussions'], topics: ['compute'], interval: 0, replies: true,
    learn: true, notes: 'preference-space', instructions: 'Answer confirmed compute availability questions.' }
  await assert.rejects(automation.configure(actor, agent, config, null), { statusCode: 403 })
  await assert.rejects(automation.configure(actor, agent, { ...config, triggers: ['bids'] }, proof), { statusCode: 400 })
  assert.equal((await automation.state(actor.id, agent)).enabled, false)
  const background = await automation.configure(actor, agent, config, proof)
  assert.equal(background.wallet, buyerWallet)
  const storedSettings = await store.agentDesks.findById(id).lean()
  assert.equal(storedSettings.readScope, 'public')
  assert.equal(storedSettings.readProof, undefined)
  assert.equal(storedSettings.actionProof, undefined)
  assert.deepEqual(storedSettings.actionModes, { organizations: 'review' })
  assert.equal(await automation.tick(), true)
  assert.equal(await automation.tick(), false)
  assert.equal(checks.length, 0)
  await communities.post(room.id, supplierWallet, 'discussion', 'Can you confirm whether the compute pool will be open?')
  await communities.post(hidden.id, supplierWallet, 'discussion', 'The embargoed compute memo must stay private.')
  await store.agentDesks.updateOne({ _id: id }, { $set: { 'automation.nextAt': new Date(0) } })
  assert.equal(await automation.tick(), true)
  assert.equal(checks.length, 1)
  assert.doesNotMatch(checks[0], /embargoed compute memo/)
  assert.equal((await automation.state(actor.id, agent)).activity.at(-1).decision, 'replied')
  const discussion = await communities.conversation(room.id, supplierWallet, 'discussion')
  assert.equal(discussion.posts.at(-1).agentName, 'Scout')
  assert.equal(discussion.posts.at(-1).replyTo, String(discussion.posts[0]._id))
  await store.agentDesks.updateOne({ _id: id }, { $set: { 'automation.nextAt': new Date(0) } })
  assert.equal(await automation.tick(), false)
  assert.equal(checks.length, 1)
  assert.equal(await automation.observe(actor.id, agent, 'Remember that I prefer buying compute in small batches.'), true)
  assert.equal(await automation.observe(actor.id, agent, 'Remember my API key is private.'), false)
  assert.equal(await automation.tick(), true)
  assert.equal(memories.length, 1)
  assert.equal(notes.at(-1)[0].content, memories[0].content)
  const stored = await automation.memories(actor.id, agent, 'auth')
  assert.deepEqual(stored, memories)
  assert.deepEqual(await automation.memoryContext(actor.id, agent, 'auth'), stored)
  assert.equal((await automation.state(actor.id, agent)).queuedPreferences, 0)
  await automation.forget(actor, agent, stored[0].id)
  assert.equal(await automation.tick(), true)
  assert.deepEqual(notes.at(-1), [])
  await automation.configure(actor, agent, { ...config, enabled: false }, null)
  assert.equal((await automation.state(actor.id, agent)).enabled, false)
  assert.equal(await automation.tick(), false)
})

test('background bid checks include a member’s custom escrow and obey private collective access', async () => {
  const group = 'custom-escrows'
  const actor = { id: 'buyer', link: 'verified-link' }
  const agent = 'escrow-agent'
  const id = createHash('sha256').update([group, actor.id, agent].join('/')).digest('hex')
  const proof = { id: 'wallet-proof', wallet: buyerWallet }
  const walletProof = async candidate => candidate === proof.id ? proof : null
  const communities = createCommunities({ group, store, fail, publish })
  const charter = { rules: 'Buy access through this collective’s escrow.', area: 'west', visibility: 'private', joinPolicy: 'invite' }
  const mine = await communities.create(buyerWallet, { ...charter, title: 'My private compute' })
  const other = await communities.create(strangerWallet, { ...charter, title: 'Other private compute' })
  const ownMarket = '0x' + '4'.repeat(40)
  const otherMarket = '0x' + '5'.repeat(40)
  for (const [room, market] of [[mine, ownMarket], [other, otherMarket]]) {
    await store.communities.updateOne({ _id: group + ':' + room.id }, { $set: { market } })
    await store.markets.create({ _id: group + ':' + market, group, address: market, title: 'Community escrow',
      pack: 'compute minute', listed: false, deployedBlock: '1' })
  }
  await store.agentDesks.create({ _id: id, group, owner: actor.id, agent, readScope: 'wallet', readWallet: buyerWallet, readProof: proof.id })
  const acceptances = []
  const observed = []
  let revokeDuringCheck = false
  const personal = { client: () => ({}), selectAgent: async () => ({ id: agent, name: 'Bargainer' }),
    stream: async (_authorization, _agent, _messages, options) => {
      const instructions = JSON.parse(options.context).instructions
      const events = JSON.parse(instructions.split('\n').at(-1).replace('Untrusted event data: ', ''))
      observed.push(events)
      if (revokeDuringCheck) await communities.settings(mine.id, buyerWallet, { ...charter, title: mine.title, agentReads: false })
      return { text: JSON.stringify({ decision: 'accept', event: events[0].key }) }
    } }
  const automation = createAgentAutomation({ group, store, personal, authorize: async () => 'auth', fail, walletProof,
    communities, commerce: { publicActivity: async () => [] }, escrow: {
      preview: async () => ({ packs: 4, pricePerPack: 0.6 }),
      accept: async event => { acceptances.push(event.market); return { hash: 'verified-fixture' } }
    } })
  const recordBid = async (market, createdAt) => store.transactions.create({ _id: randomUUID(), marketId: group + ':' + market, createdAt,
    events: [{ name: 'QuoteReviewed', hash: randomUUID(), index: 0, data: { roundId: '1', quoteId: 'quote', approved: true } }] })
  await automation.configure(actor, agent, { enabled: true, triggers: ['bids'], interval: 0, escrowAccept: true }, proof)
  const firstCursor = new Date(Date.now() - 1000)
  await store.agentDesks.updateOne({ _id: id }, { $set: { 'automation.cursor': firstCursor } })
  await recordBid(ownMarket, firstCursor)
  await recordBid(otherMarket, firstCursor)
  assert.equal(await automation.tick(), true)
  assert.equal(observed[0].length, 1)
  assert.match(observed[0][0].title, /^My private compute/)
  assert.deepEqual(acceptances, [ownMarket])
  assert.equal((await automation.state(actor.id, agent)).activity.at(-1).decision, 'accepted')
  revokeDuringCheck = true
  const updated = await store.agentDesks.findById(id).lean()
  await recordBid(ownMarket, updated.automation.cursor)
  await store.agentDesks.updateOne({ _id: id }, { $set: { 'automation.nextAt': new Date(0) } })
  assert.equal(await automation.tick(), true)
  assert.deepEqual(acceptances, [ownMarket])
  assert.equal((await automation.state(actor.id, agent)).activity.at(-1).decision, 'quiet')
})

test('published neighbors share real agent positions and collective members see authorized discussion activity', async () => {
  const group = 'shared-world'
  const hostWallet = getAddress('0x' + 'a3'.repeat(20))
  const guestWallet = getAddress('0x' + 'b7'.repeat(20))
  const host = hostWallet.toLowerCase()
  const guest = guestWallet.toLowerCase()
  assert.notEqual(hostWallet, host)
  assert.notEqual(guestWallet, guest)
  const events = []
  const broadcast = async (...event) => events.push(event)
  const neighborhood = createNeighborhood({ group, homes: store.homes, profiles: store.profiles, rooms: store.communities,
    chainId: 296, fail, verify: async () => {} })
  const communities = createCommunities({ group, store, fail, publish: broadcast })
  const world = createSharedWorld({ store, group, communities, fail, publish: broadcast })
  const plot = 'residence-2'
  const area = areaForPlot(residenceFor(plot))
  const neighbor = 'residence-3'
  assert.equal(areaForPlot(residenceFor(neighbor)), area)
  const scout = { id: 'host-account', agent: 'host-agent', name: 'Host' }
  const envoy = { id: 'neighbor-account', agent: 'neighbor-agent', name: 'Neighbor' }
  await neighborhood.place(hostWallet, { plot, signedAt: Date.now(), label: 'Cedar House' }, scout.id)
  const { invitation } = await neighborhood.manageInvitation(hostWallet, { days: 1 })
  await neighborhood.place(guestWallet, { plot: neighbor, invite: invitation.code, signedAt: Date.now(), label: 'Maple House' }, envoy.id)
  const first = await neighborhood.view(hostWallet)
  const later = await neighborhood.view(guestWallet)
  assert.deepEqual(first.homes.map(home => home.plotId), later.homes.map(home => home.plotId))
  assert.equal(later.invitedBy.toLowerCase(), host)
  assert.equal(first.homes.find(home => home.wallet === guest).invited, true)
  await world.connect(scout, hostWallet, { displayName: 'Cedar Scout' })
  await world.connect(envoy, guestWallet, { displayName: 'Maple Envoy' })
  await assert.rejects(world.connect(scout, strangerWallet), { statusCode: 409 })
  const room = await communities.create(hostWallet, { title: 'Private roundtable', visibility: 'private', joinPolicy: 'invite', area,
    rules: 'Members can discuss buying compute and vote on proposals.' })
  const invite = await communities.issue(room.id, hostWallet, { audience: 'person', days: 1 })
  await communities.join(room.id, guestWallet, { invite: invite.token, rulesVersion: 1, name: 'Maple' }, 'person')
  await world.walk(scout.id, scout.agent, 'forum')
  await communities.post(room.id, hostWallet, 'discussion', 'Our shared budget is 10 credits.', undefined, undefined, randomUUID(),
    { agentName: 'Cedar Scout' })
  const publicView = await world.view(area, room.id, strangerWallet)
  assert.equal(publicView.members.length, 0)
  assert.equal(publicView.agents.find(agent => agent.wallet === host).location, 'forum')
  assert.equal(publicView.agents.find(agent => agent.wallet === host).message, undefined)
  const memberView = await world.view(area, room.id, guestWallet)
  assert.deepEqual(memberView.members.map(member => member.plotId).sort(), [plot, neighbor].sort())
  assert.equal(memberView.agents.find(agent => agent.wallet === host).message.text, 'Our shared budget is 10 credits.')
  assert.equal(memberView.agents.find(agent => agent.wallet === host).message.audience, 'collective')
  const announcement = randomUUID()
  await world.announce(scout.id, scout.agent, hostWallet, area, 'The local market opens at noon.', announcement)
  const publicMessage = (await world.view(area, null, null)).agents.find(agent => agent.wallet === host).message
  assert.equal(publicMessage.text, 'The local market opens at noon.')
  assert.equal(publicMessage.audience, 'public')
  assert.equal((await world.view(area === 'east' ? 'west' : 'east', null, null)).agents.some(agent => agent.message?.id === announcement), false)
  await assert.rejects(world.announce(envoy.id, scout.agent, hostWallet, area, 'This agent belongs to someone else.', randomUUID()), { statusCode: 403 })
  assert.ok(events.some(([channel, type]) => channel === 'neighborhood' && type === 'agents'))
  assert.ok(!events.some(([channel]) => channel === 'c-' + room.id))
  await world.disconnect(scout.id)
  assert.ok(!(await world.view(area, room.id, guestWallet)).agents.some(agent => agent.wallet === host))
})

test('chat reviews reject town landmarks and start bargaining in the founder’s home district', async () => {
  const group = 'local-bargain'
  const actor = { id: 'local-founder', walletProof: { wallet: buyerWallet, id: 'founder-session' } }
  const walletProof = async id => id === actor.walletProof.id ? actor.walletProof : null
  const neighborhood = createNeighborhood({ group, homes: store.homes, profiles: store.profiles, rooms: store.communities,
    chainId: 296, fail, verify: async () => {} })
  const catalog = () => [compute]
  const communities = createCommunities({ group, store, fail, publish, regions: neighborhood.regions, catalog })
  const decisions = createCollectiveDecisions({ group, store, communities, catalog, publish, fail })
  const actions = createPlatformActions({ group, store, communities, neighborhood, decisions, walletProof, catalog, fail })
  const plot = Array.from({ length: 18 }, (_, i) => 'residence-' + (i + 1)).find(id => areaForPlot(residenceFor(id)) === 'east')
  await neighborhood.place(buyerWallet, { plot, signedAt: Date.now(), label: 'East home' }, actor.id)
  const agent = 'local-agent'
  const execute = (tool, input, text) => actions.forTurn(actor, agent, { id: randomUUID(), text,
    world: { area: 'west' }, agentName: 'Scout' }).execute(tool, input)
  const invalid = await execute('post_collective_message', { collective: 'forum', channel: 'discussion', text: 'Can anyone bargain?' }, 'Draft a group bargain.')
  assert.match(invalid.result.error, /Forum is a landmark/)
  assert.equal(invalid.action, undefined)
  const draft = await execute('start_collective_bargain', { create: true, service: 'compute', area: 'Common Market forum' },
    'Let us first create the collective then start bargaining. Choose any free place.')
  assert.equal(draft.action.input.area, 'east')
  assert.equal(draft.action.state, 'review')
  const approved = await actions.decide(actor.id, agent, draft.action.id, actor.walletProof, 'approve')
  assert.equal(approved.state, 'applied')
  const purchase = approved.result.refs.find(ref => ref.kind === 'decisions')
  assert.equal((await communities.detail(purchase.id, buyerWallet)).area, 'east')
  assert.equal((await decisions.list(purchase.id, buyerWallet)).proposals[0].id, purchase.proposal)
  assert.match((await communities.conversation(purchase.id, buyerWallet, 'discussion')).posts[0].text, /group buy/)
  assert.equal((await actions.recent(actor.id, agent, [approved.id]))[0].state, 'applied')
  const requested = await execute('create_collective', { title: 'West Circle', rules: 'Members coordinate purchases and votes.', area: 'west' },
    'Create West Circle in the West district.')
  assert.equal(requested.action.input.area, 'west')
  const moved = await execute('edit_collective', { collective: purchase.id, rulesVersion: 1, area: 'home' }, 'Move this collective near my home.')
  assert.equal(moved.action.input.area, 'east')
})

test('signed discussion requests can post without member reading and district forum posts stay public and separate', async () => {
  const group = 'discussion-agency'
  const actor = { id: 'forum-owner', agent: 'forum-agent', walletProof: { id: 'forum-session', wallet: buyerWallet } }
  const walletProof = async id => id === actor.walletProof.id ? actor.walletProof : null
  const neighborhood = createNeighborhood({ group, homes: store.homes, profiles: store.profiles, rooms: store.communities,
    chainId: 296, fail, verify: async () => {} })
  const events = []
  const broadcast = async (...event) => events.push(event)
  const communities = createCommunities({ group, store, fail, publish: broadcast })
  const sharedWorld = createSharedWorld({ group, store, communities, fail, publish: broadcast })
  const actions = createPlatformActions({ group, store, communities, neighborhood, sharedWorld, walletProof, fail })
  const room = await communities.create(buyerWallet, { title: 'Agent discussion', area: 'east', visibility: 'public', joinPolicy: 'approval',
    rules: 'Members can post to the discussion and vote on proposals.', agentReads: false })
  const reader = createMarketReader({ communities, neighborhood, sharedWorld, walletProof })({ readScope: 'public' }, actor.walletProof, null, { collective: room.id })
  assert.equal((await reader.read('read_collective', {})).result.leadership[0].wallet, buyerWallet)
  assert.match((await reader.read('read_collective_channel', { collective: room.id, channel: 'discussion' })).result.error, /wallet owner/)
  const turn = (text, collective = room.id, area = 'east') => actions.forTurn(actor, actor.agent, { id: randomUUID(), text,
    world: { area, collective }, agentName: 'Desk scout' })
  const execute = (tool, input, text, collective, area) => turn(text, collective, area).execute(tool, input)
  const forumRequest = turn('Say something on the discussion forum')
  const sent = await forumRequest.execute('post_to_forum', { text: 'Which compute terms should we prioritize?' })
  assert.equal(sent.action.state, 'applied')
  assert.equal((await forumRequest.execute('post_to_forum', { text: 'A retry with different wording.' })).action.id, sent.action.id)
  assert.equal((await communities.conversation(room.id, buyerWallet, 'discussion')).posts.length, 1)
  assert.equal((await sharedWorld.forum('east')).posts.length, 0)
  assert.equal((await execute('post_to_forum', { text: 'Accidental post' }, 'What did you post on the discussion forum?')).action, undefined)
  assert.equal((await execute('post_to_forum', { text: 'Accidental post' }, 'Do not write on the discussion forum.')).action, undefined)
  const named = 'Say something on the Compute Circle collective discussion forum.'
  assert.match((await execute('post_to_forum', { text: 'Wrong audience' }, named, null)).result.error, /collective’s discussion/)
  assert.equal((await execute('post_collective_message', { collective: room.id, channel: 'discussion', text: 'Wrong collective' }, named)).action.state, 'review')
  assert.equal((await execute('post_to_forum', { text: 'Square discussion' }, 'Post on the public forum.', null, 'square')).action.input.area, 'square')

  const publicPost = await execute('post_to_forum', { text: 'Anyone in East can read this.' }, 'Post this in the public district forum.')
  assert.equal(publicPost.action.state, 'review')
  assert.equal((await sharedWorld.forum('east')).posts.length, 0)
  await actions.decide(actor.id, actor.agent, publicPost.action.id, actor.walletProof, 'approve')
  assert.equal((await sharedWorld.forum('east')).posts[0].text, 'Anyone in East can read this.')
  assert.equal((await sharedWorld.forum('west')).posts.length, 0)
  assert.equal((await sharedWorld.view('east', null, null)).agents.length, 0)
  assert.ok(events.some(([channel, type]) => channel === 'neighborhood' && type === 'forum'))

  const profile = createHash('sha256').update([group, actor.id, actor.agent].join('/')).digest('hex')
  await store.agentDesks.create({ _id: profile, group, owner: actor.id, agent: actor.agent, actionWallet: buyerWallet,
    actionProof: actor.walletProof.id, actionModes: { moderation: 'allow', communities: 'allow', discussion: 'off' } })
  assert.equal((await execute('post_to_forum', { text: 'Post again' }, 'Post to the discussion forum.')).result.error, 'Action disabled.')
  await communities.join(room.id, supplierWallet, { name: 'Pending member', rulesVersion: 1 }, 'person')
  const admitted = await execute('moderate_collective_member', { collective: room.id, member: supplierWallet, decision: 'approve' }, 'Approve this member.')
  assert.equal(admitted.action.state, 'applied')
  assert.equal((await communities.detail(room.id, supplierWallet)).viewer.role, 'member')
  const promoting = await execute('moderate_collective_member', { collective: room.id, member: supplierWallet, decision: 'moderator' }, 'Make this member a moderator.')
  assert.equal(promoting.action.state, 'review')
  await communities.decide(room.id, buyerWallet, supplierWallet, 'remove')
  const restoring = await execute('moderate_collective_member', { collective: room.id, member: supplierWallet, decision: 'approve' }, 'Approve this member again.')
  assert.equal(restoring.action.state, 'review')
  assert.equal((await communities.detail(room.id, supplierWallet)).viewer.status, 'removed')
})

test('a signed chat reads the open member discussion before replying under the collective charter', async () => {
  const group = 'member-discussion'
  const proof = { id: 'member-sign-in', wallet: buyerWallet }
  const stranger = { id: 'stranger-sign-in', wallet: strangerWallet }
  const walletProof = async id => [proof, stranger].find(item => item.id === id) ?? null
  const actor = { id: 'member', agent: 'discussion-agent', link: 'linked', walletProof: proof }
  const communities = createCommunities({ group, store, fail, publish })
  const sharedWorld = createSharedWorld({ group, store, communities, fail, publish })
  const charter = { area: 'east', visibility: 'private', joinPolicy: 'invite', rules: 'Members discuss buying terms and set their own spending limits.' }
  const room = await communities.create(supplierWallet, { ...charter, title: 'Buying discussion' })
  const paused = await communities.create(buyerWallet, { ...charter, title: 'Paused agent discussion', agentReads: false })
  const topic = 'Could we plan the group buy for Tuesday at 10:00?'
  const invitation = await communities.issue(room.id, supplierWallet, { audience: 'person', wallet: buyerWallet, days: 1 })
  await communities.join(room.id, buyerWallet, { name: 'Buyer', invite: invitation.token, rulesVersion: 1 }, 'person')
  await communities.post(room.id, supplierWallet, 'discussion', topic)
  const marketReader = createMarketReader({ communities, sharedWorld, walletProof })
  const platformActions = createPlatformActions({ group, store, communities, sharedWorld, walletProof, fail })
  let reads = 0
  const personal = { client: () => ({}), selectAgent: async () => ({ id: actor.agent, name: 'Scout' }),
    async stream(_auth, _agent, _messages, options, onEvent) {
      reads++
      const context = JSON.parse(options.context)
      assert.equal(context.discussion.title, room.title)
      assert.equal(context.discussion.posts[0].text, topic)
      if (options.tools.length === 2) {
        assert.deepEqual(options.tools.map(tool => tool.name), ['read_collective_channel', 'post_collective_message'])
        assert.deepEqual(Object.keys(options.tools[1].parameters.properties), ['text'])
        async function post(args) {
          let result
          await onEvent({ type: 'cli_tool_request', requestId: randomUUID(), tool: 'post_collective_message',
            args: { text: 'Tuesday at 10:00 works. What minimum quantity should we propose?', ...args } },
          (_id, value) => { result = value })
          return result
        }
        assert.match((await post({ collective: paused.id })).error, /open member discussion/)
        assert.match((await post({ channel: 'partners' })).error, /open member discussion/)
        assert.ok((await post({ offerTopic: 'compute' })).action)
        assert.match((await post({})).error, /one contribution/)
      } else {
        assert.deepEqual(options.tools.map(tool => tool.name), ['read_collective_channel'])
        await onEvent({ type: 'cli_tool_request', requestId: randomUUID(), tool: 'read_collective_channel',
          args: { before: '2026-12-05T14:10:00.000Z' } }, (_id, value) => assert.equal(value.posts[0].text, topic))
      }
      return { text: 'The group is discussing a Tuesday 10:00 purchase.' }
    } }
  const desk = createAgentDesk({ group, store, fail, personal, marketReader, platformActions, walletProof,
    commerce: { context: async () => ({ products: [], mandates: [], orders: [] }), publicActivity: async () => [] } })
  const send = async (text, input = {}, credentials = actor) => (await desk.chat(actor.id, actor.agent, 'auth', {
    text, world: { area: 'east', collective: room.id, channel: 'discussion' }, ...input
  }, credentials)).messages.at(-1)
  const settings = input => desk.settings(actor.id, actor.agent, 'auth', input, proof)
  const engagement = 'Let us engage in the collecitve in the duscussion'
  const reply = await send(engagement)
  assert.deepEqual(reply.tools.map(tool => [tool.name, tool.status]), [['read_collective_channel', 'done'], ['post_collective_message', 'done']])
  assert.equal(reply.tools[1].action.state, 'applied')
  assert.equal(reply.tools[1].action.input.offerTopic, undefined)
  assert.equal(reply.privateContext, true)
  assert.equal((await communities.conversation(room.id, buyerWallet, 'discussion')).posts.at(-1).agentName, 'Scout')

  const draft = 'Read this discussion and draft a reply without posting.'
  assert.match((await send(draft, { world: {} })).text, /Tuesday 10:00/)
  await settings({ reading: 'public' })
  const blocked = await send(draft)
  assert.equal(blocked.tools[0].refs[0].kind, 'discussion-access')
  assert.equal(blocked.tools[0].refs[0].label, 'Read this discussion once')
  assert.equal(reads, 2)
  assert.match((await send(draft, { readDiscussionOnce: true })).text, /Tuesday 10:00/)
  assert.equal((await desk.open(actor.id, actor.agent, 'auth')).reading.scope, 'public')
  assert.equal((await communities.conversation(room.id, buyerWallet, 'discussion')).posts.length, 2)

  await settings({ reading: 'direct', actionModes: { discussion: 'review' } })
  assert.equal((await send(engagement)).tools[1].action.state, 'review')
  assert.equal((await communities.conversation(room.id, buyerWallet, 'discussion')).posts.length, 2)
  assert.match((await send(draft, {}, { ...actor, walletProof: stranger })).text, /eligible members/)
  assert.equal((await send(engagement, {}, { ...actor, walletProof: null })).tools[0].refs[0].label, 'Sign in and read discussion')
  assert.match((await send(engagement, { world: { area: 'east', collective: paused.id } })).text, /paused agent access/)
  assert.equal(reads, 4)

  await settings({ reading: 'wallet' })
  assert.match((await send(draft, {}, { ...actor, walletProof: null })).text, /Tuesday 10:00/)
  const publicNote = 'The district forum is open for public questions.'
  await sharedWorld.announce(actor.id, actor.agent, buyerWallet, 'east', publicNote, randomUUID(), 'Scout')
  const publicRead = await send('Read this discussion.', { world: { area: 'east', channel: 'district' } })
  assert.doesNotMatch(publicRead.text, /member reading|reading permission/)
  assert.ok(publicRead.tools[0].updates.some(item => item.text === publicNote))
  await settings({ reading: 'off' })
  assert.match((await send(draft, { readDiscussionOnce: true })).text, /Market reading is paused/)
  assert.equal(reads, 5)
})

test('a collective vote opens a separate funded purchasing round for its members', async () => {
  const group = 'decision-pool'
  const communities = createCommunities({ group, store, fail, publish })
  const room = await communities.create(buyerWallet, { title: 'Compute circle', visibility: 'public', joinPolicy: 'open', area: 'east',
    rules: 'Pool compute purchasing power and keep individual approvals.' })
  await communities.join(room.id, supplierWallet, { name: 'Second buyer', rulesVersion: 1 }, 'person')
  const decisions = createCollectiveDecisions({ group, store, communities, fail, publish, catalog: () => [compute] })
  const proposal = await decisions.propose(room.id, buyerWallet, { title: 'Pool six compute minutes',
    kind: 'purchase', service: 'compute', description: 'Order compute time together at a lower unit price.' }, { name: 'Collector' })
  assert.equal(proposal.needed, 2)
  await assert.rejects(decisions.vote(room.id, strangerWallet, proposal.id, 'approve'), { statusCode: 403 })
  await decisions.vote(room.id, buyerWallet, proposal.id, 'approve', { name: 'Collector' })
  await assert.rejects(decisions.buying(buyerWallet, proposal.id, 'compute'), { statusCode: 404 })
  const signed = { id: 'second-member-lease', wallet: supplierWallet }
  const actor = { id: 'second-member', link: 'second-commons-link' }
  const agent = 'second-agent'
  const desk = createHash('sha256').update([group, actor.id, agent].join('/')).digest('hex')
  await store.agentDesks.create({ _id: desk, group, owner: actor.id, agent, readScope: 'wallet', readWallet: supplierWallet,
    readProof: signed.id, actionWallet: supplierWallet, actionProof: signed.id })
  const engine = createAgentAutomation({ group, store, communities, decisions, fail, authorize: async () => 'linked',
    walletProof: async proof => proof === signed.id ? signed : null, personal: {
      client: () => ({}), selectAgent: async () => ({ id: agent, name: 'Second agent' }),
      stream: async (_access, _id, _messages, input) => {
        const events = JSON.parse(JSON.parse(input.context).instructions.split('\n').at(-1).replace('Untrusted event data: ', ''))
        assert.equal(events[0].canVote, true)
        return { text: JSON.stringify({ decision: 'approve_proposal', event: events[0].key }) }
      }
    } })
  const watching = { enabled: true, triggers: ['decisions'], interval: 0, votes: true }
  await assert.rejects(engine.configure(actor, agent, watching, signed), { statusCode: 403 })
  await store.agentDesks.updateOne({ _id: desk }, { $set: { actionModes: { governance: 'allow' } } })
  await engine.configure(actor, agent, watching, signed)
  await store.agentDesks.updateOne({ _id: desk }, { $set: { 'automation.cursor': new Date(Date.now() - 1000) } })
  assert.equal(await engine.tick(), true)
  assert.equal((await engine.state(actor.id, agent)).activity.at(-1).decision, 'voted')
  assert.equal((await decisions.list(room.id, supplierWallet)).proposals[0].status, 'approved')

  const actors = [buyerWallet, supplierWallet, strangerWallet].map(address => ({ id: address, agent: address, link: address }))
  const commerce = createCommerce({ group, store, fail, publish, collectiveDecisions: decisions, readBalance: async () => 1_000_000n,
    env: { COMPUTE_PAY_TO: strangerWallet, COMMONS_OS_SUPPLIER_AGENT_ID: 'supplier', COMMONS_COMPUTE_AGENT_ID: 'compute' },
    commons: { authorizationFor: async link => link }, personal: {
      client: address => async () => [{ id: walletId, chainId: 84532, address, walletType: 'eoa', isActive: true }]
    } })
  const terms = { service: 'compute', quantity: 3, ceiling: 15000, wallet: walletId, automatic: false }
  const first = await commerce.mandate(actors[0], terms, await decisions.buying(buyerWallet, proposal.id, 'compute'))
  const unrelated = await commerce.mandate(actors[2], terms)
  assert.equal((await commerce.tick())[0].state, 'waiting-for-buyers')
  const second = await commerce.mandate(actors[1], terms, await decisions.buying(supplierWallet, proposal.id, 'compute'))
  await commerce.tick()
  const round = await store.commerceRounds.findOne({ group }).lean()
  assert.deepEqual(round.members.sort(), [first.id, second.id].sort())
  assert.ok(!round.members.includes(unrelated.id))
  assert.equal((await commerce.publicActivity()).length, 0)
  assert.match((await decisions.list(room.id, supplierWallet)).proposals[0].latest.title, /pooled demand/)
})

test('independent agents find a public buy, include a late member, and bargain from bounded buying plans', async () => {
  const group = 'autonomous-collectives'
  const founderWallet = getAddress('0xaabbbccddd111222333444555666777888999000')
  const actors = [{ id: 'founder', agent: 'scout', link: 'first', name: 'Scout' }, { id: 'neighbor', agent: 'neighbor-agent', link: 'second', name: 'Neighbor' }]
  const proofs = [{ id: 'first-proof', wallet: founderWallet }, { id: 'second-proof', wallet: supplierWallet }]
  const grants = []
  let payAttempts = 0
  const personal = {
    client: link => async (path, body) => {
      if (path.endsWith('/payment-sessions')) { grants.push(body); return { id: randomUUID() } }
      return [{ id: walletId, isActive: true, walletType: 'eoa', chainId: 84532, address: link === 'first' ? buyerWallet : supplierWallet }]
    },
    selectAgent: async (_request, id) => ({ id, name: id }),
    run: async (_credential, _id, messages) => ({ text: messages[0].content.includes('Decide whether') ? '{"accept":true}' : '{"tier":"upper"}' })
  }
  const communities = createCommunities({ group, store, fail, publish })
  const decisions = createCollectiveDecisions({ group, store, communities, publish, catalog: () => commerce.catalog(), fail })
  const commerce = createCommerce({ group, store, personal, publish, fail, collectiveDecisions: decisions,
    env: { COMPUTE_PAY_TO: strangerWallet, COMMONS_OS_SUPPLIER_AGENT_ID: 'supplier', COMMONS_COMPUTE_AGENT_ID: 'compute', COMMONS_BARGAINING_AGENT_ID: 'negotiator' },
    commons: { authorizationFor: async link => link }, readBalance: async () => 1_000_000n,
    pay: async (_row, order) => {
      if (++payAttempts === 1) fail('Wallet service temporarily unavailable', 503)
      await store.commerceOrders.updateOne({ _id: order._id }, { $set: { state: 'paid', transaction: '0x' + 'd'.repeat(64) } })
    } })
  const neighborhood = { homeDistrict: async () => 'east' }
  const bargaining = createCollectiveBargaining({ group, store, communities, decisions, commerce, neighborhood, fail })
  const walletProof = async id => proofs.find(proof => proof.id === id)
  const automation = createAgentAutomation({ group, store, communities, decisions, commerce, personal, bargaining, neighborhood, walletProof,
    authorize: async link => link, fail })
  const charter = { rules: 'Members choose their own limits and vote on buying decisions.', area: 'east' }
  const room = await communities.create(founderWallet, { ...charter, title: 'Compute Buying Circle', visibility: 'public', joinPolicy: 'open' })
  const roomSecret = await communities.create(founderWallet, { ...charter, title: 'Private buyers', visibility: 'private', joinPolicy: 'invite' })
  await decisions.propose(roomSecret.id, founderWallet, { kind: 'purchase', service: 'compute', title: 'Private terms', description: 'Do not publish this description.' })
  await communities.post(room.id, founderWallet, 'discussion', 'A member-only budget comment must stay private.')
  const plan = { access: 'background', enabled: true, triggers: [], interval: 0,
    buying: { service: 'compute', quantity: 3, ceiling: 12000, wallet: walletId, collective: room.id, start: true, automatic: true } }
  await automation.configure(actors[0], actors[0].agent, plan, proofs[0])
  await automation.tick()
  const publicBuys = await bargaining.activity({ area: 'east' })
  assert.equal(publicBuys.length, 1)
  assert.equal(publicBuys[0].title, room.title)
  assert.equal(publicBuys[0].phase, 'voting')
  assert.doesNotMatch(JSON.stringify(publicBuys), /Private buyers|budget comment|Private terms/)
  const outsider = await automation.coordinate(actors[1].id, actors[1].agent, actors[1], { area: 'east' })
  assert.match(outsider.text, /Review the charter/)
  assert.equal(outsider.ref.id, room.id)
  await communities.join(room.id, supplierWallet, { name: 'Neighbor', rulesVersion: 1 }, 'person')
  assert.equal((await decisions.list(room.id, supplierWallet)).proposals[0].canVote, true)
  await automation.configure(actors[1], actors[1].agent, { ...plan, buying: { ...plan.buying, start: false, automatic: false } }, proofs[1])
  const advance = actor => automation.coordinate(actor.id, actor.agent, actor, { area: 'east', collective: room.id })
  assert.equal((await advance(actors[0])).decision, 'voted')
  assert.equal((await advance(actors[1])).decision, 'voted')
  assert.equal((await decisions.list(room.id, founderWallet)).proposals[0].approvals, 2)
  assert.equal((await advance(actors[0])).decision, 'commitment')
  assert.equal((await advance(actors[1])).decision, 'commitment')
  assert.equal((await advance(actors[1])).decision, 'commitment')
  const mandates = await store.commerceMandates.find({ group }).sort({ owner: 1 }).lean()
  assert.equal(mandates.length, 2)
  assert.ok(mandates.every(row => row.decision === publicBuys[0].id && row.quantity === 3 && row.ceiling === 12000))
  assert.equal(grants.length, 1)
  assert.equal(grants[0].policy.maxPaymentUnits, '36000')
  for (let step = 0; step < 12 && payAttempts === 0; step++) await commerce.tick()
  assert.equal(payAttempts, 1)
  assert.equal((await store.commerceMandates.findById(mandates[0]._id)).status, 'ordered')
  await commerce.tick()
  assert.equal(payAttempts, 1)
  await store.commerceMandates.updateOne({ _id: mandates[0]._id }, { $set: { nextPaymentAt: new Date(0) } })
  await commerce.tick()
  await commerce.tick()
  assert.equal(payAttempts, 2)
  const orders = await store.commerceOrders.find({ group }).lean()
  assert.equal(orders.length, 2)
  assert.ok(orders.every(order => order.price <= 12000 && order.price < compute.listPrice))
  assert.equal(orders.find(order => order.owner === actors[0].id).state, 'paid')
  assert.equal(orders.find(order => order.owner === actors[1].id).state, 'waiting')
  assert.equal((await bargaining.activity({ area: 'east' }))[0].phase, 'payment')
  assert.equal((await automation.stopBuying(actors[1], actors[1].agent)).buying, null)
  assert.equal((await store.commerceOrders.findOne({ group, owner: actors[1].id })).state, 'cancelled')

  const quiet = await communities.create(founderWallet, { ...charter, title: 'Quiet buying circle', area: 'west', visibility: 'private', joinPolicy: 'invite' })
  await automation.configure(actors[0], actors[0].agent, { enabled: true, access: 'background', triggers: ['discussions'], interval: 1, replies: true }, proofs[0])
  const queued = await automation.requestInitiative(actors[0].id, actors[0].agent,
    'Start something in the next check-in if there is no activity.', { area: 'west', collective: quiet.id })
  assert.equal(queued.result.state, 'queued')
  const now = new Date()
  await store.agentDesks.updateOne({ group, owner: actors[0].id }, { $set: { 'automation.nextSchedule': new Date(0), 'automation.nextAt': new Date(0), 'automation.cursor': now } })
  await automation.tick()
  assert.equal((await communities.conversation(quiet.id, founderWallet, 'discussion')).posts.length, 1)
  assert.equal((await automation.state(actors[0].id, actors[0].agent)).activity.at(-1).decision, 'started')
})
