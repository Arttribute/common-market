import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createAgentDesk } from '../src/agent-desk.mjs'
import { createCommerce } from '../src/commerce.mjs'
import { createCommunities } from '../src/communities.mjs'
import { createPlatformActions } from '../src/market-actions.mjs'
import { createNeighborhood } from '../src/neighborhood.mjs'
import { createOrganizations } from '../src/organizations.mjs'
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
