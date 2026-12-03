import assert from 'node:assert/strict'
import test from 'node:test'
import { rankNeighbors, rankPlots, residenceFor } from '../public/neighborhood.js'
import { routeBetween } from '../public/town-map.js'

const address = i => '0x' + i.toString(16).padStart(40, '0')
const sample = [
  { wallet: address(1), plotId: 'residence-13', interests: ['compute', 'ai'] },
  { wallet: address(2), plotId: 'residence-2', interests: ['energy'] },
  { wallet: address(3), plotId: 'residence-7', interests: ['ai'] },
  { wallet: address(4), plotId: 'residence-3', interests: ['ai'] },
  { wallet: address(5), plotId: 'residence-4', interests: [] }
]

test('the map ranks real homes by invitations, follows, shared collectives and interest overlap', () => {
  const ranked = rankNeighbors(sample, {
    wallet: address(4), invitedBy: address(2), follows: [address(3)], members: [address(1)],
    interests: ['ai', 'compute']
  })
  assert.deepEqual(ranked.map(item => [item.wallet, item.reason, item.score]), [
    [address(2), 'Invitation', 40],
    [address(3), 'Following', 30],
    [address(1), 'Shared collective', 28]
  ])
})

test('an invitation suggests the nearest vacant residential plot by walkable distance', () => {
  const host = sample[0]
  const hostPlot = residenceFor(host.plotId)
  const options = rankPlots(sample, [], { invitation: host })
  assert.ok(options.every(plot => !sample.some(record => record.plotId === plot.plotId)))
  assert.deepEqual(options.map(plot => plot.distance), options.map(plot => plot.distance).toSorted((a, b) => a - b))
  assert.equal(options[0].distance, routeBetween(options[0].gate, hostPlot.gate).length)
  assert.ok(options[0].distance < routeBetween('home', hostPlot.gate).length)
})

test('new visitors get stable, varied residential previews and existing square claims still resolve', () => {
  const seeds = ['guest-a', 'guest-b', 'guest-c', 'guest-d']
  const chosen = seeds.map(seed => rankPlots([], [], { seed })[0].plotId)
  assert.ok(chosen.every(plot => plot.startsWith('residence-')))
  assert.ok(new Set(chosen).size > 1)
  assert.deepEqual(seeds.map(seed => rankPlots([], [], { seed })[0].plotId), chosen)
  assert.ok(rankPlots([{ plotId: 'square' }], [], { home: 'square' }).some(plot => plot.plotId === 'square'))
})
