import assert from 'node:assert/strict'
import test from 'node:test'
import { tallyRecommendation } from '../src/recommendations.mjs'

test('collective picks need a majority of eligible members and at least two approvals', () => {
  const proposal = { kind: 'collective', votes: { one: { support: true }, two: { support: true }, other: { support: true } } }
  assert.deepEqual(tallyRecommendation(proposal, ['one', 'two', 'three']), { yes: 2, no: 0, threshold: 2, status: 'approved' })
  assert.equal(tallyRecommendation(proposal, ['one', 'two', 'three', 'four']).status, 'pending')
  assert.equal(tallyRecommendation(proposal, ['one']).status, 'pending')
})

test('personal recommendations exclude the nominee and lose approval if another member withdraws it', () => {
  const proposal = { kind: 'person', target: 'one', votes: { one: { support: true }, two: { support: true }, three: { support: true } } }
  const members = ['one', 'two', 'three']
  assert.equal(tallyRecommendation(proposal, members).status, 'approved')
  proposal.votes.three.support = null
  assert.deepEqual(tallyRecommendation(proposal, members), { yes: 1, no: 0, threshold: 2, status: 'pending' })
  proposal.votes.three.support = false
  assert.equal(tallyRecommendation(proposal, members).status, 'declined')
})
