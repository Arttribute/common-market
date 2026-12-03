import assert from 'node:assert/strict'
import test from 'node:test'
import { presenceState } from '../src/presence.mjs'

test('storefronts require a majority of distinct funded participants and lose approval when quorum disappears', () => {
  const supplier = 'supplier'
  const round = { phase: 2, timestamp: 10n, deadline: 20n,
    offers: [{ id: 'bid', supplierActive: true, review: 0 }],
    members: ['a', 'b', 'c'].map(owner => ({ owner, deposit: 1n })) }
  const application = { supplier, bid: 'bid', threshold: 2, electorate: ['a', 'b', 'c'],
    votes: { a: { support: true }, outsider: { support: true } } }
  assert.deepEqual(presenceState(application, round), { yes: 1, no: 0, status: 'pending' })
  application.votes.b = { support: true }
  assert.deepEqual(presenceState(application, round), { yes: 2, no: 0, status: 'approved' })
  assert.equal(presenceState(application, { ...round, members: round.members.slice(1) }).status, 'pending')
  assert.equal(presenceState(application, { ...round, strikeActive: true, incumbent: supplier }).status, 'suspended')
  assert.equal(presenceState(application, { ...round, timestamp: 20n }).status, 'closed')
})
