import { isAddressEqual } from 'viem'
import { describeDecision } from './agents.mjs'

export function fitsMandate(member, quote) {
  return quote.price <= member.maxPrice
    && quote.latencyMs <= member.maxLatencyMs
    && (!quote.retainsData || member.allowDataRetention)
}

export function assessOffer(round, offer, referencePrice, identity, requireIdentity) {
  const matching = round.members.filter(member => BigInt(member.deposit) > 0n && fitsMandate(member, offer))
  const matchingPacks = matching.reduce((sum, member) => sum + member.packs, 0)
  const ceiling = Math.floor(referencePrice * 110 / 100)
  let issue
  if (!offer.supplierActive) issue = 'Supplier approval was withdrawn.'
  else if (round.strikeActive && isAddressEqual(round.incumbent, offer.supplier)) issue = 'Supplier is suspended in this renewal.'
  else if (requireIdentity && !identity?.verified) issue = 'ENS must match the supplier wallet and advertise an A2A endpoint.'
  else if (offer.price > ceiling) issue = 'Price exceeds the reference ceiling.'
  else if (matching.length < round.minimumMembers || matchingPacks < offer.minPacks) issue = 'Too few mandates qualify for this volume tier.'
  else if (matchingPacks > offer.maxPacks) issue = 'The offer cannot serve all matching commitments.'

  return { issue, matchingMembers: matching.length, matchingPacks, ceiling }
}

export async function evaluateOffers({ round, agents, referencePrice, verifySupplier, requireIdentity = false }) {
  const reviewed = []
  for (const offer of round.offers) {
    const identity = verifySupplier ? await verifySupplier(offer.supplier) : null
    const checks = assessOffer(round, offer, referencePrice, identity, requireIdentity)
    const result = checks.issue ? { approve: false, source: 'Market policy', reason: checks.issue } : await agents.run({
      role: 'treasurer',
      task: 'review',
      input: {
        offer: {
          price: offer.price, latencyMs: offer.latencyMs, minPacks: offer.minPacks,
          maxPacks: offer.maxPacks, retainsData: offer.retainsData
        },
        referencePrice,
        policy: { ...checks, passes: !checks.issue, issue: checks.issue || null },
        supplierApproved: offer.supplierActive,
        ...(requireIdentity ? { ensVerified: Boolean(identity?.verified) } : {})
      }
    })
    if (typeof result.approve !== 'boolean') throw new Error('The treasurer returned no valid approval decision.')
    reviewed.push({
      id: offer.id,
      price: offer.price,
      latencyMs: offer.latencyMs,
      ...checks,
      issue: checks.issue ?? (result.approve ? null : 'The treasurer declined this offer.'),
      approved: !checks.issue && result.approve,
      identity,
      agent: describeDecision(result)
    })
  }
  return reviewed
}

export async function recommendOffer(reviewed, agents) {
  const candidates = reviewed.filter(offer => offer.approved)
    .sort((a, b) => a.price - b.price || b.matchingPacks - a.matchingPacks || a.latencyMs - b.latencyMs)
  if (!candidates.length) return null
  const result = await agents.run({
    role: 'bargaining',
    task: 'shortlist',
    input: {
      candidates: candidates.map(offer => ({
        quoteId: offer.id,
        price: offer.price,
        matchingPacks: offer.matchingPacks,
        matchingMembers: offer.matchingMembers,
        latencyMs: offer.latencyMs
      }))
    }
  })
  if (!candidates.some(offer => offer.id === result.quoteId)) {
    throw new Error('The bargaining agent selected a quote outside the approved shortlist.')
  }
  return { id: result.quoteId, agent: describeDecision(result) }
}

export async function decideForBuyer(member, offer, agents) {
  const fits = fitsMandate(member, offer)
  const result = await agents.run({
    role: 'personal',
    task: 'accept',
    input: {
      mandate: {
        packs: member.packs, maxPrice: member.maxPrice, maxLatencyMs: member.maxLatencyMs,
        allowDataRetention: member.allowDataRetention
      },
      quote: { price: offer.price, latencyMs: offer.latencyMs, retainsData: offer.retainsData }
    }
  })
  if (typeof result.accept !== 'boolean') throw new Error('The personal agent returned no valid acceptance decision.')
  return { accept: fits && result.accept, agent: describeDecision(result) }
}
