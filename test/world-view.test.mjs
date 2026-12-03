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

test('membership, followed collectives and interests build distinct neighborhoods from the same public registry', () => {
  const publicMap = projectWorld(defaults)
  assert.deepEqual(publicMap.neighborhood, [])
  assert.equal(publicMap.landmarks.length, 5)
  assert.match(publicMap.home.plotId, /^residence-/)
  assert.equal(publicMap.landmarks.find(item => item.key === ai).gate, 'collective')
  const tailored = projectWorld({
    ...defaults, wallet, interests: ['energy', 'compute'], follows: [compute],
    affiliations: [{ address: hardware, status: 'funded', delegated: true }]
  })
  assert.deepEqual(tailored.neighborhood.map(item => [item.key, item.standing]), [
    [hardware, 'funded'], [compute, 'following'], [ai, 'related'], [energy, 'related']
  ])
  const halls = tailored.landmarks.filter(item => [hardware, compute].includes(item.key))
  assert.ok(halls.every(hall => ['homeWest', 'homeEast'].includes(hall.gate)))
  assert.equal(new Set(halls.map(hall => hall.gate)).size, 2)
  assert.notEqual(projectWorld({ ...defaults, interests: ['energy'] }).home.plotId, publicMap.home.plotId)
  assert.ok(tailored.landmarks.find(item => item.key === 'home').color)
  assert.equal(tailored.delegated, true)
  assert.ok(projectWorld({ ...defaults, interests: ['energy'] }).landmarks.find(item => item.key === energy).standing === 'related')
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

test('approved storefronts appear next to their chosen hall and unapproved bidders have no plot', () => {
  const market = { address: ai, round: { id: '7', phase: 2, timestamp: '90', deadline: '110',
    incumbent, strikeActive: true, offers: [{ supplier: bidder, id: 'first' }, { supplier: bidder, id: 'second' }] },
    storefronts: [{ supplier: bidder, bid: 'first', status: 'approved', name: 'Model provider' },
      { supplier: incumbent, bid: 'other', status: 'suspended', name: 'Incumbent' }] }
  const map = projectWorld({ ...defaults, market, interests: ['ai'] })
  assert.ok(map.landmarks.find(item => item.key === bidder).gate.startsWith('storefront'))
  assert.equal(map.landmarks.some(item => item.key === incumbent), false)
  assert.equal(projectWorld({ ...defaults, market, selected: energy }).landmarks.some(item => item.key === bidder), false)
  assert.equal(projectWorld({ ...defaults, market: { ...market, storefronts: [] } }).landmarks.some(item => item.key === bidder), false)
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
