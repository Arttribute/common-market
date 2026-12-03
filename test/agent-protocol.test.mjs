import assert from 'node:assert/strict'
import test from 'node:test'
import { delegatedBids } from '../src/agent-protocol.mjs'

const address = n => '0x' + n.toString(16).padStart(40, '0')
const [owner, delegate, stranger, incumbent, supplier] = [1, 2, 3, 4, 5].map(address)
const round = {
  phase: 2, timestamp: 10n, deadline: 20n, strikeActive: true, incumbent,
  members: [{ owner, delegate, deposit: 1n, packs: 1, maxPrice: 100, maxLatencyMs: 300, allowDataRetention: false }],
  offers: [
    { id: 'suspended', supplier: incumbent, price: 50, latencyMs: 300, supplierActive: true, review: 1, retainsData: false },
    { id: 'overpriced', supplier, price: 101, latencyMs: 300, supplierActive: true, review: 1, retainsData: false },
    { id: 'retaining', supplier, price: 50, latencyMs: 300, supplierActive: true, review: 1, retainsData: true },
    { id: 'pending', supplier, price: 50, latencyMs: 300, supplierActive: true, review: 0, retainsData: false },
    { id: 'matching', supplier, price: 50, latencyMs: 200, supplierActive: true, review: 1, retainsData: false }
  ]
}

test('external buyers see only currently cleared bids under their active on-chain delegation', () => {
  assert.deepEqual(delegatedBids(round, owner, delegate).offers.map(item => item.id), ['matching'])
  assert.equal(delegatedBids(round, owner, stranger), null)
  assert.equal(delegatedBids({ ...round, timestamp: 20n }, owner, delegate), null)
  assert.equal(delegatedBids({ ...round, members: [{ ...round.members[0], deposit: 0n }] }, owner, delegate), null)
})
