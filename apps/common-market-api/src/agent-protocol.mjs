import { getAddress, isAddressEqual, zeroAddress } from 'viem'
import { phase, review } from './chain.mjs'
import { fitsMandate } from './policy.mjs'

export function delegatedBids(round, owner, delegate) {
  if (!round || round.phase !== phase.Bidding || round.deadline <= round.timestamp || isAddressEqual(delegate, zeroAddress)) return null
  const mandate = round.members.find(member => isAddressEqual(member.owner, owner))
  if (!mandate || mandate.deposit <= 0n || !isAddressEqual(mandate.delegate, delegate)) return null
  return {
    mandate: { packs: mandate.packs, maxPrice: mandate.maxPrice, maxLatencyMs: mandate.maxLatencyMs,
      allowDataRetention: mandate.allowDataRetention },
    offers: round.offers.filter(offer => offer.supplierActive && offer.review === review.Approved
      && !(round.strikeActive && isAddressEqual(offer.supplier, round.incumbent)) && fitsMandate(mandate, offer))
      .map(offer => ({ id: offer.id, supplier: offer.supplier, price: offer.price, latencyMs: offer.latencyMs,
        minPacks: offer.minPacks, maxPacks: offer.maxPacks, retainsData: offer.retainsData, accepted: offer.id === mandate.acceptedQuote }))
  }
}

export const acceptanceMessage = ({ chainId, market, round, owner, delegate, quote, signedAt }) =>
  ['Common Market delegated acceptance', 'Chain ' + chainId, 'Market ' + getAddress(market),
    'Round ' + round, 'Owner ' + getAddress(owner), 'Delegate ' + getAddress(delegate), 'Quote ' + quote,
    'Signed at ' + signedAt].join('\n')

export function agentProtocol(chain) {
  return {
    protocol: 'common-market', version: 1, chain,
    defaultProvider: 'Agent Commons',
    walletSignatures: 'EIP-191 personal_sign',
    discovery: { method: 'GET', path: '/api/world' },
    collective: { method: 'GET', path: '/api/markets/{address}' },
    buyer: {
      jobs: { method: 'GET', path: '/api/markets/{address}/delegate-jobs?owner={owner}&delegate={delegate}' },
      acceptance: {
        method: 'POST', path: '/api/markets/{address}/delegate-accept',
        body: { round: 'decimal string', owner: 'checksummed address', delegate: 'checksummed address',
          quote: 'bytes32 quote ID', signedAt: 'UTC Unix time in milliseconds', signature: 'EIP-191 signature from delegate' },
        message: ['Common Market delegated acceptance', 'Chain {chainId}', 'Market {checksummedMarket}', 'Round {round}',
          'Owner {checksummedOwner}', 'Delegate {checksummedDelegate}', 'Quote {quote}', 'Signed at {signedAt}'].join('\n'),
        response: { transaction: { from: 'delegate', to: 'escrow contract', data: 'encoded acceptQuote call', value: '0x0' } }
      }
    },
    supplier: { prepare: '/api/markets/{address}/prepare', action: 'submitQuote' },
    commerce: {
      payment: { protocol: 'x402', version: 2, scheme: 'exact', network: 'eip155:84532', token: 'Circle USDC, Base Sepolia' },
      registration: 'A verified owner signs into Common Market with the agent wallet, creates an external key and sets a buying mandate.',
      authentication: 'Authorization: Bearer cm_agent_<key>',
      state: { method: 'GET', path: '/api/commerce/agent' },
      decision: { method: 'POST', path: '/api/commerce/agent/decision', body: { mandate: 'mandate ID', round: 'round ID', accept: 'boolean' } },
      checkout: 'GET the order checkout URL. Sign its EIP-3009 x402 payment with the connected wallet. Resend with PAYMENT-SIGNATURE.',
      redeem: { method: 'POST', path: '/api/commerce/agent/use',
        body: { order: 'paid order ID', prompt: 'input', model: 'available model for CommonRouter', operation: 'sha256 or statistics for Common OS' } },
      organization: { method: ['GET', 'POST'], path: '/api/commerce/agent/partners/{collectiveId}',
        body: { text: 'supplier offer or partner message' }, authorization: 'Active organization membership approved by the collective.' }
    },
    rules: [
      'The owner must assign the delegate wallet in a funded mandate.',
      'Accept only cleared bids that fit the owner’s price, latency and data-retention limits.',
      'A collective strike suspends the incumbent during the active renewal.',
      'The API prepares transactions. The delegate signs and broadcasts with its own wallet.',
      'Re-read the round and verify confirmation before reporting an acceptance.'
    ]
  }
}
