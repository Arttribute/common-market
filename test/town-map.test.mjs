import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildings, districts, homePlots, supplierPlots, storefrontPlots, residences, roads, pond,
  canPlaceBuilding, canPlant, gatePoint, positionAlong, routeBetween
} from '../public/town-map.js'

const lots = [...new Set([...Object.values(buildings), ...districts, ...homePlots, ...supplierPlots, ...storefrontPlots, ...residences.slice(1)])]
const gates = lots.filter(place => place.gate)

test('landmarks connect in both directions and journeys stay on the same paved streets', () => {
  const onStreet = ({ x, y }) => roads.some(({ from, to, width }) => {
    const nearest = [Math.max(from[0], Math.min(x, to[0])), Math.max(from[1], Math.min(y, to[1]))]
    return Math.hypot(x - nearest[0], y - nearest[1]) <= width / 2
  })
  assert.ok(roads.every(({ from, to }) => from[0] === to[0] || from[1] === to[1]))
  for (const origin of gates) {
    for (const destination of gates) {
      const route = routeBetween(origin.gate, destination.gate)
      const start = positionAlong(route, 0)
      const end = positionAlong(route, 1)
      assert.deepEqual([start.x, start.y], gatePoint(origin.gate))
      assert.deepEqual([end.x, end.y], gatePoint(destination.gate))
      for (let sample = 0; sample <= 100; sample++) {
        assert.ok(onStreet(positionAlong(route, sample / 100)), origin.gate + ' to ' + destination.gate)
      }
    }
  }
})

test('plots and trees stay on land with room between buildings and streets', () => {
  lots.forEach((plot, i) => assert.ok(canPlaceBuilding(plot, lots.slice(0, i))))
  const lot = { width: 80, depth: 20 }
  assert.equal(canPlaceBuilding({ ...lot, x: pond.x, y: pond.y }), false)
  assert.equal(canPlaceBuilding({ ...lot, x: pond.x, y: pond.y + pond.ry + 12 }), false)
  assert.equal(canPlaceBuilding({ ...lot, x: 1200, y: 640 }), false)
  assert.equal(canPlaceBuilding({ ...lot, x: 8, y: 40 }), false)
  assert.equal(canPlaceBuilding({ ...lot, x: 900, y: 591 }, [buildings.home]), false)
  assert.equal(canPlant(pond.x, pond.y, 14), false)
})
