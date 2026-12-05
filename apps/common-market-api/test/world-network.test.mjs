import assert from 'node:assert/strict'
import test from 'node:test'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { createOrganizations } from '../src/organizations.mjs'
import { createCommunities } from '../src/communities.mjs'
import { createMarketReader } from '../src/market-knowledge.mjs'
import { connectStore } from '../src/store.mjs'
import { rankPlots, residenceFor, worldRegions } from '@common-market/core/neighborhood.js'
import { residences, storefrontsFor, routeBetween } from '@common-market/core/town-map.js'
import { projectWorld } from '@common-market/core/world-view.js'

const wallet = n => '0x' + String(n).padStart(40, '0')
const fail = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) }
const available = residences.filter(plot => plot.plotId !== 'square')
const claims = count => available.slice(0, count).map((plot, index) => ({ plotId: plot.plotId, wallet: wallet(index + 1) }))

test('occupied homes open the next region and invitations use its own vacant road plots', () => {
  assert.equal(worldRegions(claims(available.length - 4)).length, 2)
  const homes = claims(available.length - 3)
  assert.equal(worldRegions(homes).at(-1).id, 'region-2')
  const host = { plotId: 'region-2/' + available[0].plotId, wallet: wallet(70), label: 'New neighbor' }
  assert.equal(residenceFor(host.plotId).gate, available[0].gate)
  const options = rankPlots([...homes, host], [], { invitation: host })
  assert.equal(options[0].region, 'region-2')
  assert.notEqual(options[0].plotId, host.plotId)
  assert.ok(routeBetween(residenceFor(host.plotId).gate, options[0].gate).length > 0)
  const map = projectWorld({ entries: [], district: 'region-2', land: { homes: [...homes, host] } })
  assert.equal(map.area.id, 'region-2')
  assert.equal(map.landmarks.filter(place => place.resident).length, 1)
  assert.equal(map.landmarks.find(place => place.resident).label, host.label)
  assert.equal(new Set(storefrontsFor('region-2').map(place => place.gate)).size, storefrontsFor('region-2').length)
})

test('co-owners can operate an approved organization and discussions obey both layers of permission', async () => {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.0.14' } })
  const store = await connectStore({ uri: mongo.getUri(), dbName: 'world_network_test' })
  const owner = wallet(1)
  const coOwner = wallet(2)
  const outsider = wallet(3)
  const moderator = wallet(4)
  const profile = { name: 'Shared Compute', about: 'We offer independent compute capacity to the collective.' }
  const service = { name: 'Batch compute', about: 'Run asynchronous compute tasks with the shared team.', terms: 'Quote on request', published: true }
  const terms = { name: profile.name, note: profile.about, benefit: 'Priority capacity for collective members.', rulesVersion: 1 }
  try {
    const organizations = createOrganizations({ group: 'qa', store, fail })
    const communities = createCommunities({ group: 'qa', store, organizations, fail, publish: async () => {},
      regions: async () => worldRegions(claims(available.length - 3)) })
    const org = await organizations.create(owner, profile)
    const { code } = await organizations.invite(org.id, owner)
    await organizations.accept(coOwner, code)
    await assert.rejects(organizations.accept(outsider, code), { statusCode: 404 })
    await assert.rejects(organizations.service(org.id, outsider, service), { statusCode: 404 })
    await organizations.service(org.id, coOwner, service)
    assert.deepEqual((await organizations.list(null)).public[0].services.map(row => row.name), [service.name])
    const charter = { title: 'Builders collective', visibility: 'public', joinPolicy: 'approval', area: 'region-2',
      organizations: true, rules: 'Approved partners may offer capacity to members.' }
    const room = await communities.create(moderator, charter)
    await communities.join(room.id, owner, { ...terms, organization: org.id }, 'organization')
    await assert.rejects(communities.storefront(room.id, coOwner, { publish: true }, org.id), { statusCode: 403 })
    await communities.decide(room.id, moderator, owner, 'approve', org.id)
    const shop = await communities.storefront(room.id, coOwner, { publish: true }, org.id)
    assert.ok(storefrontsFor('region-2').some(place => place.gate === shop.storefront))
    assert.equal((await communities.storefront(room.id, owner, { publish: true }, org.id)).storefront, shop.storefront)
    assert.equal((await communities.directory(null)).partners[0].gate, shop.storefront)
    await communities.post(room.id, coOwner, 'partners', 'Capacity in December is available now.', org.id, 'Compute')
    assert.equal((await communities.offers(moderator, ['compute'])).length, 1)
    assert.deepEqual(await communities.offers(moderator, ['internet']), [])
    assert.deepEqual(await communities.offers(outsider, ['compute']), [])
    await assert.rejects(communities.conversation(room.id, coOwner, 'discussion', undefined, org.id), { statusCode: 403 })
    await assert.rejects(communities.agentMessages(room.id, outsider, 'partners', { organization: org.id }), { statusCode: 404 })
    const makeReader = createMarketReader({ communities, organizations, unit: 'HBAR', walletProof: async id => id === 'active' ? { wallet: coOwner } : null })
    const args = { collective: room.id, channel: 'partners', organization: org.id, query: 'December' }
    const publicReader = makeReader({ readScope: 'public' })
    assert.match((await publicReader.read('read_collective_channel', args)).result.error, /wallet/)
    const reader = makeReader({ readScope: 'wallet', readWallet: coOwner, readProof: 'active' })
    assert.equal((await reader.read('read_collective_channel', args)).result.posts.length, 1)
    await communities.settings(room.id, moderator, { ...charter, agentReads: false })
    assert.match((await reader.read('read_collective_channel', args)).result.error, /paused agent access/)
    assert.deepEqual(await communities.offers(moderator, ['compute']), [])
    assert.equal((await communities.conversation(room.id, coOwner, 'partners', undefined, org.id)).posts.length, 1)
    await communities.decide(room.id, moderator, owner, 'remove', org.id)
    assert.equal((await communities.directory(null)).partners.length, 0)
  } finally {
    await store.close()
    await mongo.stop()
  }
})
