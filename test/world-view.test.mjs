import assert from 'node:assert/strict'
import test from 'node:test'
import { collectiveInterests, normalizeInterests } from '../public/interests.js'
import { projectWorld } from '../public/world-view.js'

const address = n => '0x' + n.toString(16).padStart(40, '0')
const [ai, energy, compute, hardware, wallet, delegate, bidder, incumbent] = Array.from({ length: 8 }, (_, i) => address(i + 1))
const entries = [ { address: ai, title: 'AI Inference', pack: 'Model credits' },
  { address: energy, title: 'Solar purchasing', pack: 'Energy pack' },
  { address: compute, title: 'Cloud compute', pack: 'GPU hours' },
  { address: hardware, title: 'Shared laptops', pack: 'Hardware' } ]
const defaults = { entries, selected: ai }

test('districts share the same occupied plots and collective halls across viewer preferences', () => {
  const homes = [{ wallet, plotId: 'residence-2', label: 'Cedar house' }, { wallet: bidder, plotId: 'residence-4', label: 'Willow house' }]
  const rooms = entries.map(entry => ({ id: entry.address, market: entry.address, title: entry.title, area: 'west', visibility: 'public' }))
  rooms.unshift({ id: 'private', title: 'Private space', area: 'west', visibility: 'private' })
  const config = { ...defaults, district: 'west', communities: rooms }
  const publicMap = projectWorld({ ...config, wallet: bidder, land: { homes, owned: 'residence-4' } })
  assert.deepEqual(publicMap.neighborhood, [])
  assert.equal(publicMap.home.plotId, 'residence-4')
  const tailored = projectWorld({
    ...config, wallet, land: { homes, owned: 'residence-2' }, interests: ['energy', 'compute'], follows: [compute],
    affiliations: [{ address: hardware, status: 'funded', delegated: true }]
  })
  assert.deepEqual(tailored.neighborhood.map(item => [item.key, item.standing]), [
    [hardware, 'funded'], [compute, 'following'], [ai, 'related'], [energy, 'related']
  ])
  const scene = map => map.landmarks.map(item => [item.gate, item.label, item.x, item.y]).sort()
  assert.deepEqual(scene(tailored), scene(publicMap))
  assert.deepEqual(tailored.focus, publicMap.focus)
  assert.equal(tailored.landmarks.some(place => place.label === 'Private space'), false)
  assert.equal(tailored.delegated, true)
})

test('each invitation previews a vacant plot beside its inviter even with an existing home or preview', () => {
  const homes = [{ wallet: bidder, plotId: 'residence-13', label: 'Host home' }, { wallet, plotId: 'residence-2' }]
  const visit = projectWorld({ ...defaults, wallet, previewPlot: 'residence-1', land: { owned: 'residence-2', homes,
    invitedBy: incumbent, invitation: { wallet: bidder, plotId: 'residence-13' } } })
  assert.equal(visit.home.plotId, visit.plotOptions[0].plotId)
  assert.notEqual(visit.home.plotId, 'residence-2')
  assert.equal(visit.inviterPlot.plotId, 'residence-13')
  assert.equal(visit.people[0].wallet, bidder)
  assert.equal(visit.landmarks.find(item => item.inviter).label, 'Host home')

  const preview = projectWorld({ ...defaults, invitePreview: { plotId: 'residence-13', label: 'Guest preview' }, land: { homes } })
  assert.notEqual(preview.inviterPlot.plotId, 'residence-13')
  assert.notEqual(preview.home.plotId, preview.inviterPlot.plotId)
  assert.equal(preview.landmarks.find(item => item.key === 'inviter-preview').label, 'Guest preview')
  assert.ok(!preview.people.some(person => person.label === 'Guest preview'))
})

test('approved partner storefronts stay fixed when viewers select different escrow rounds', () => {
  const partners = [{ id: bidder, name: 'Model provider', community: ai, area: 'east' }]
  const map = projectWorld({ ...defaults, partners, district: 'east', interests: ['ai'] })
  const site = map.landmarks.find(item => item.key === 'partner/' + bidder)
  assert.ok(site.gate.startsWith('storefront'))
  const occupiedOnOtherView = projectWorld({ ...defaults, partners, district: 'east', selected: energy }).landmarks
    .find(item => item.key === site.key)
  assert.deepEqual(occupiedOnOtherView, site)
  assert.equal(projectWorld({ ...defaults, partners, district: 'west' }).landmarks.some(item => item.key === site.key), false)
})

test('the agent returns to the named owned home while the viewer browses or visits another district', () => {
  const homes = [{ wallet, plotId: 'residence-2', label: 'Cedar house' }, { wallet: bidder, plotId: 'residence-13' }]
  const land = { wallet, owned: homes[0].plotId, homes, invitation: { wallet: bidder, plotId: homes[1].plotId } }
  const visit = projectWorld({ ...defaults, wallet, district: 'east', land })
  assert.notEqual(visit.home.plotId, land.owned)
  assert.equal(visit.agentHome.plotId, land.owned)
  assert.equal(visit.agentHome.label, 'Cedar house')
  assert.equal(visit.agentHome.claimed, true)
  const guest = projectWorld({ ...defaults, district: 'east' })
  assert.equal(guest.agentHome.plotId, guest.home.plotId)
  assert.equal(guest.agentHome.label, 'Your home')
})

test('community recommendations bring real residences and halls ahead of interest matches', () => {
  const homes = [{ wallet: bidder, plotId: 'residence-7', interests: [] },
    { wallet: incumbent, plotId: 'residence-8', interests: ['energy'] }]
  const source = { address: ai, title: 'AI Inference' }
  const map = projectWorld({ ...defaults, follows: [ai], interests: ['energy'], land: { homes }, recommendations: [
    { kind: 'collective', target: hardware, source }, { kind: 'person', target: bidder, source }
  ] })
  assert.deepEqual(map.neighborhood.map(item => item.key), [ai, hardware, energy])
  assert.equal(map.neighborhood[1].status, 'Recommended by AI Inference')
  assert.deepEqual(map.people.map(item => item.wallet), [bidder, incumbent])
  assert.equal(map.landmarks.find(item => item.key === 'neighbor/' + bidder).plotId, 'residence-7')
})

test('the selected account snapshot overrides stale affiliations and checks the connected wallet', () => {
  const market = { address: ai, round: { id: '1', phase: 1, timestamp: '90', deadline: '110', offers: [] },
    account: { wallet, lastAllocation: 0, mandate: { deposit: '1', delegate } } }
  assert.equal(projectWorld({ ...defaults, market, wallet }).delegated, true)
  assert.equal(projectWorld({ ...defaults, market, wallet: bidder }).delegated, false)
  const expired = { ...market, round: { ...market.round, timestamp: '111' } }
  assert.equal(projectWorld({ ...defaults, market: expired, wallet }).delegated, false)
  const revoked = { ...market, account: { ...market.account, mandate: null } }
  assert.deepEqual(projectWorld({ ...defaults, market: revoked, wallet,
    affiliations: [{ address: ai, status: 'funded', delegated: true }] }).neighborhood, [])
})

test('interest tags normalize and link to matching collective descriptions', () => {
  assert.deepEqual(normalizeInterests(['  Home  Internet ', 'Energy', 'ENERGY']), ['energy', 'home internet'])
  assert.deepEqual(collectiveInterests(entries[0], ['ai', 'compute', 'energy']), ['ai', 'compute'])
  assert.throws(() => normalizeInterests(['%$']), /short interest/)
})
