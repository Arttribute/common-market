import assert from 'node:assert/strict'
import test from 'node:test'
import { generateAsset, newAsset, parseAsset, roles } from '../public/assets.js'

test('generated buildings and avatars conform to the editable asset format', () => {
  for (const role of Object.keys(roles)) {
    const avatar = generateAsset('avatar', role)
    assert.deepEqual(parseAsset(avatar, 'avatar'), avatar)
  }
  const building = generateAsset('building')
  assert.deepEqual(parseAsset(building, 'building'), building)
})

test('the workshop rejects unsupported materials and asset types', () => {
  assert.throws(() => parseAsset({ ...newAsset('building'), palette: 'unbounded' }, 'building'), /palette/)
  assert.throws(() => parseAsset(newAsset('avatar'), 'building'), /design file/)
})
