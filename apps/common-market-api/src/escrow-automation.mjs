import { isAddressEqual } from 'viem'
import { withSigner } from './automation.mjs'
import { delegatedBids } from './agent-protocol.mjs'
import { jsonSafe } from './chain.mjs'

export function createEscrowAutomation({ markets, readRound, signer, store, unit, shareTransaction, communities, auditEscrow }) {
  if (!signer) return null

  async function opportunity(event, owner) {
    const entry = await markets.get(event.market)
    if (!entry) return null
    const room = await communities?.byMarket(entry.address)
    if (room?.agentWrites === false || (entry.listed === false && !room)) return null
    if (room?.visibility === 'private' && (room.agentReads === false || !(await communities.identity(room, owner)).role)) return null
    const round = await readRound(entry)
    if (round?.id.toString() !== event.round) return null
    const eligible = delegatedBids(round, owner, signer.address)
    const member = eligible && round.members.find(item => isAddressEqual(item.owner, owner))
    if (!member || !/^0x0{64}$/i.test(member.acceptedQuote)) return null
    const quote = eligible.offers.find(item => item.id === event.quote && !item.accepted)
    return quote ? { entry: { ...entry, liveAllowed: room?.visibility !== 'private' }, round, quote, mandate: eligible.mandate } : null
  }

  return {
    async preview(event, owner) {
      const result = await opportunity(event, owner)
      if (!result) return null
      return jsonSafe({ pricePerPack: Number(result.quote.price) / 100, currency: unit,
        packs: result.mandate.packs, maximumPricePerPack: Number(result.mandate.maxPrice) / 100,
        latencyMs: result.quote.latencyMs, retainsData: result.quote.retainsData })
    },
    async accept(event, owner) {
      return withSigner(store, signer, async () => {
        const result = await opportunity(event, owner)
        if (!result) return null
        const receipt = await signer.send(result.entry.address, 'acceptQuote', [result.round.id, result.quote.id, owner])
        await shareTransaction(result.entry, receipt)
        await auditEscrow?.(result.entry, { round: result.round.id, role: 'personal', action: 'acceptQuote', transaction: receipt,
          quote: result.quote.id, approved: true, agent: { source: 'Agent Commons' } })
        return receipt
      })
    }
  }
}
