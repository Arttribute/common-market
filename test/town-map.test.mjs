import assert from 'node:assert/strict'
import test from 'node:test'
import { buildings, districts, supplierPlots, gatePoint, positionAlong, routeBetween } from '../public/town-map.js'

test('every landmark connects to the same walkable streets in both directions', () => {
  for (const place of [...Object.values(buildings), ...districts, ...supplierPlots]) {
    for (const [origin, destination] of [['home', place.gate], [place.gate, 'home']]) {
      const route = routeBetween(origin, destination)
      assert.ok(route)
      const start = positionAlong(route, 0)
      const end = positionAlong(route, 1)
      assert.deepEqual([start.x, start.y], gatePoint(origin))
      assert.deepEqual([end.x, end.y], gatePoint(destination))
    }
  }
})

test('supplier journeys cross on the bridge centerline', () => {
  const route = routeBetween('forum', 'supplierNorth')
  const onBridge = route.steps.filter(({ point: [x] }) => x > 855 && x < 1002)
  assert.ok(onBridge.length >= 10)
  assert.ok(onBridge.every(({ point: [, y] }) => Math.abs(y - 451) < .01))
})
