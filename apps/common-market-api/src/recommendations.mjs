import { phase } from './chain.mjs'
import { recommendationMessage } from '@common-market/core/recommendations.js'

const lower = value => value.toLowerCase()
const kinds = ['person', 'collective']

function participants(round) {
  if (!round) return []
  if (round.phase === phase.Settled) return round.members.filter(member => member.allocatedPacks > 0)
  if ([phase.Joining, phase.Bidding].includes(round.phase) && round.timestamp < round.deadline) {
    return round.members.filter(member => member.deposit > 0n)
  }
  return []
}

export function tallyRecommendation(record, members) {
  const electorate = record.kind === 'person' ? members.filter(wallet => wallet !== record.target) : members
  const votes = electorate.map(wallet => record.votes?.[wallet]?.support)
  const yes = votes.filter(vote => vote === true).length
  const no = votes.filter(vote => vote === false).length
  const threshold = Math.max(2, Math.floor(electorate.length / 2) + 1)
  const status = yes >= threshold ? 'approved'
    : electorate.length >= threshold && no > electorate.length - threshold ? 'declined' : 'pending'
  return { status, threshold, yes, no }
}

export function createRecommendations({ store, markets, group, chainId, verify, fail }) {
  const marketId = address => group + ':' + lower(address)
  const proposalId = (entry, round, kind, target) => [marketId(entry.address), round, kind, lower(target)].join(':')

  async function listings(records) {
    const keys = kind => records.filter(item => item.kind === kind).map(item => marketId(item.target))
    const people = keys('person')
    const collectives = keys('collective')
    const [profiles, entries] = await Promise.all([
      people.length ? store.profiles.find({ _id: { $in: people }, 'interests.0': { $exists: true } },
        { _id: 0, wallet: 1, name: 1, interests: 1 }).lean() : [],
      collectives.length ? store.markets.find({ _id: { $in: collectives } },
        { _id: 0, address: 1, title: 1, pack: 1 }).lean() : []
    ])
    return new Map([...profiles.map(profile => ['person:' + lower(profile.wallet), profile]),
      ...entries.map(entry => ['collective:' + lower(entry.address), entry])])
  }

  async function board(entry, round, wallet, admitted) {
    if (!round) return { items: [], nominationKinds: [] }
    const voter = wallet && lower(wallet)
    const buying = participants(round)
    const records = await store.recommendations.find({ marketId: marketId(entry.address), round: String(round.id) })
      .sort({ createdAt: -1, _id: 1 }).lean()
    const nominationKinds = admitted && buying.some(member => lower(member.owner) === voter)
      ? kinds.filter(kind => !records.some(item => item.proposedBy === voter && item.kind === kind)) : []
    if (!records.length) return { items: [], nominationKinds }
    const current = markets.binding(entry)
    // Revoking admission releases current deposits. Past allocations remain on chain.
    const active = round.phase === phase.Settled ? await Promise.all(buying.map(async member =>
      (await current.read('credentials', [member.owner], round.block))[1] ? member : null)) : buying
    const members = active.filter(Boolean).map(member => lower(member.owner))
    const available = await listings(records)
    return { nominationKinds, items: records.flatMap(item => {
      const listing = available.get(item.kind + ':' + item.target)
      if (!listing) return []
      return [{ kind: item.kind, target: item.target, reason: item.reason, listing,
        ...tallyRecommendation(item, members), canVote: Boolean(admitted && members.includes(voter)
          && (item.kind !== 'person' || item.target !== voter)) }]
    }) }
  }

  async function feed(addresses) {
    const keys = [...new Set(addresses.map(marketId))]
    if (!keys.length) return []
    const active = await store.recommendations.distinct('marketId', { marketId: { $in: keys } })
    if (!active.length) return []
    const entries = await store.markets.find({ _id: { $in: active } }, { address: 1, title: 1 }).lean()
    const items = []
    for (let i = 0; i < entries.length; i += 4) {
      const boards = await Promise.all(entries.slice(i, i + 4).map(async entry => {
        const round = await markets.binding(entry).currentMembership()
        const { items } = await board(entry, round)
        return items.filter(item => item.status === 'approved').map(item => ({
          ...item, source: { address: entry.address, title: entry.title }
        }))
      }))
      items.push(...boards.flat())
    }
    return items
  }

  async function authenticate(action, entry, wallet, body, kind, target, choice) {
    if (!kinds.includes(kind)) fail('Choose a person or a collective.', 400)
    if (!/^[1-9][0-9]{0,17}$/.test(String(body.round))) fail('Choose a collective with a current round.', 400)
    if (kind === 'person' && lower(wallet) === lower(target)) fail('Members can curate other people’s profiles.', 403)
    if (kind === 'collective' && lower(entry.address) === lower(target)) fail('Choose another collective.', 400)
    const { signedAt, signature } = body
    const message = recommendationMessage({ action, chain: chainId, market: entry.address, round: body.round,
      wallet, signedAt, kind, target, ...choice })
    await verify(wallet, signature, signedAt, message)
    const market = markets.binding(entry)
    const round = await market.currentMembership()
    if (!round || String(round.id) !== String(body.round)) fail('This recommendation belongs to a different round.', 409)
    if (!participants(round).some(member => lower(member.owner) === lower(wallet))
      || !(await market.read('credentials', [wallet], round.block))[1]) {
      fail('Verified buyers in the current round can curate recommendations.', 403)
    }
    return round
  }

  async function nominate(entry, wallet, { kind, target, reason: input, ...body }) {
    const reason = typeof input === 'string' ? input.trim() : ''
    if (reason.length < 12 || reason.length > 240) fail('Explain the recommendation in 12 to 240 characters.', 400)
    const round = await authenticate('nominate', entry, wallet, body, kind, target, { reason })
    const available = await listings([{ kind, target }])
    if (!available.size) fail('Choose a published profile or a registered collective.', 404)
    const proposedBy = lower(wallet)
    try {
      await store.recommendations.create({
        _id: proposalId(entry, round.id, kind, target), marketId: marketId(entry.address), round: String(round.id),
        kind, target: lower(target), reason, proposedBy,
        votes: { [proposedBy]: { support: true, signedAt: body.signedAt, signature: body.signature } }
      })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail(error.keyPattern?._id ? 'Members are already voting on this recommendation.'
        : 'Members can nominate one person and one collective per round.', 409)
    }
    return { kind, target }
  }

  async function vote(entry, wallet, kind, target, body) {
    const { support, signedAt } = body
    if (![true, false, null].includes(support)) fail('Approve, decline or withdraw your vote.', 400)
    const round = await authenticate('vote', entry, wallet, body, kind, target, { support })
    const _id = proposalId(entry, round.id, kind, target)
    const field = 'votes.' + lower(wallet)
    const result = await store.recommendations.updateOne({ _id, $or: [
      { [field]: { $exists: false } }, { [field + '.signedAt']: { $lt: signedAt } }
    ] }, { $set: { [field]: { support, signedAt, signature: body.signature } } })
    if (!result.matchedCount) {
      if (!await store.recommendations.exists({ _id })) fail('This recommendation is not on the collective’s board.', 404)
      fail('A newer vote is already on record.', 409)
    }
    return { target, support }
  }

  return { board, feed, nominate, vote }
}
