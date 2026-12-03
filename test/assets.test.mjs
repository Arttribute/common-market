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

test('legacy pixel avatars import as editable mascots and retain their color', () => {
  const legacy = {
    schema: 'common-market.asset', version: 1, type: 'avatar',
    outfit: 'apron', accent: 'jade', hair: 'cap', skin: 'warm'
  }
  assert.deepEqual(parseAsset(legacy, 'avatar'), {
    schema: 'common-market.asset', version: 2, type: 'avatar',
    body: 'seed', accent: 'jade', face: 'bright', accessory: 'cap'
  })
  assert.throws(() => parseAsset({ ...legacy, hair: 'unknown' }, 'avatar'), /unsupported/)
})

test('saved buildings gain controllable lighting and retain their original design choices', () => {
  const existing = {
    schema: 'common-market.asset', version: 1, type: 'building',
    architecture: 'bazaar', palette: 'moss', ornament: 'lanterns', accent: 'coral'
  }
  assert.deepEqual(parseAsset(existing, 'building'), { ...existing, version: 2, lighting: 'amber' })
  assert.throws(() => parseAsset({ ...newAsset('building'), lighting: 'url(example)' }, 'building'), /lighting/)
})
