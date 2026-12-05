import { phase, review } from './chain.mjs'

const lower = address => address.toLowerCase()
const bidding = round => round?.phase === phase.Bidding && round.timestamp < round.deadline

function eligible(round, excluded) {
  return round.members.filter(member => member.deposit > 0n && lower(member.owner) !== excluded)
    .map(member => lower(member.owner))
}

function termsOf(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const benefit = typeof body.benefit === 'string' ? body.benefit.trim() : ''
  if (name.length < 2 || name.length > 36 || benefit.length < 12 || benefit.length > 300
    || !['none', 'demand'].includes(body.sharing) || !/^0x[0-9a-f]{64}$/i.test(body.bid)) {
    throw Object.assign(new Error('Enter a storefront name, a benefit for the collective and an on-chain bid.'), { statusCode: 400 })
  }
  return { name, benefit, sharing: body.sharing, bid: body.bid.toLowerCase() }
}

export function presenceState(application, round) {
  const quote = round.offers.find(offer => offer.id === application.bid)
  const open = bidding(round)
  const owners = new Set(eligible(round, lower(application.supplier)))
  const choices = application.electorate.filter(owner => owners.has(owner)).map(owner => application.votes?.[owner]?.support)
  const yes = choices.filter(choice => choice === true).length
  const no = choices.filter(choice => choice === false).length
  const suspended = !quote?.supplierActive || quote.review === review.Rejected
    || (round.strikeActive && lower(round.incumbent) === lower(application.supplier))
  const status = !open ? 'closed' : suspended ? 'suspended' : yes >= application.threshold ? 'approved'
    : no > application.electorate.length - application.threshold ? 'declined' : 'pending'
  return { yes, no, status }
}

export function createPresences({ store, markets, verify, fail }) {
  const key = (entry, round) => entry._id + ':' + round
  const applicationId = (entry, round, supplier) => key(entry, round) + ':' + lower(supplier)

  async function currentRound(entry, expected) {
    const market = markets.binding(entry)
    const latest = await market.read('latestRound')
    if (!latest || String(latest) !== expected) fail('This storefront belongs to a different round.', 409)
    const round = await market.snapshot(latest)
    if (!bidding(round)) fail('Storefront requests and voting are open during bidding.', 409)
    return { market, round }
  }

  async function list(entry, round, wallet, admitted) {
    if (!round) return []
    const records = await store.presences.find({ roundKey: key(entry, round.id) }).sort({ createdAt: 1 }).lean()
    return records.map(application => {
      const { yes, no, status } = presenceState(application, round)
      const owner = wallet && lower(wallet)
      const mine = owner === lower(application.supplier)
      const report = mine && status === 'approved' && application.sharing === 'demand' && round.fundedMembers >= 3
        ? { fundedWallets: round.fundedMembers, committedPacks: round.totalPacks }
        : null
      return {
        supplier: application.supplier, name: application.name, benefit: application.benefit,
        sharing: application.sharing, bid: application.bid, threshold: application.threshold,
        yes, no, status, report,
        canVote: Boolean(admitted && owner && ['pending', 'approved', 'declined'].includes(status)
          && application.electorate.includes(owner) && eligible(round, lower(application.supplier)).includes(owner)),
        myVote: application.votes?.[owner]?.support ?? null
      }
    })
  }

  async function apply(entry, wallet, body) {
    const { name, benefit, sharing, bid } = termsOf(body)
    const { signedAt, round: expected } = body
    await verify({ kind: 'application', wallet, entry, expected, signedAt, signature: body.signature,
      terms: ['Bid ' + bid, 'Name ' + JSON.stringify(name), 'Collective benefit ' + JSON.stringify(benefit), 'Demand summary ' + sharing] })
    const { round } = await currentRound(entry, expected)
    const quote = round.offers.find(offer => offer.id === bid && lower(offer.supplier) === lower(wallet))
    if (!quote?.supplierActive || quote.review === review.Rejected
      || (round.strikeActive && lower(round.incumbent) === lower(wallet))) {
      fail('Use an eligible on-chain bid from your supplier wallet.', 403)
    }
    const electorate = eligible(round, lower(wallet))
    const threshold = Math.max(2, round.minimumMembers, Math.floor(electorate.length / 2) + 1)
    if (electorate.length < threshold) fail('There are too few eligible funded members to vote on a storefront.', 409)
    try {
      await store.presences.create({
        _id: applicationId(entry, expected, wallet), roundKey: key(entry, expected), supplier: wallet,
        name, benefit, sharing, bid, electorate, threshold, votes: {}
      })
    } catch (error) {
      if (error.code === 11000) fail('This supplier already has a storefront application for this round.', 409)
      throw error
    }
    return { status: 'pending', threshold }
  }

  async function vote(entry, wallet, supplier, body) {
    const { signedAt, support, round: expected } = body
    if (typeof support !== 'boolean') fail('Choose whether the collective should grant this storefront.', 400)
    await verify({ kind: 'vote', wallet, entry, expected, signedAt, signature: body.signature,
      terms: ['Supplier ' + lower(supplier), 'Approve ' + support] })
    const _id = applicationId(entry, expected, supplier)
    const application = await store.presences.findById(_id).lean()
    if (!application) fail('This storefront application does not exist.', 404)
    const { market, round } = await currentRound(entry, expected)
    const owner = lower(wallet)
    const credential = await market.read('credentials', [wallet], round.block)
    if (!credential[1] || !application.electorate.includes(owner) || !eligible(round, lower(supplier)).includes(owner)) {
      fail('Only eligible funded wallets can vote on this storefront.', 403)
    }
    if (presenceState(application, round).status === 'suspended') fail('The supplier is unavailable for this round.', 409)
    const field = 'votes.' + owner
    const result = await store.presences.updateOne({ _id, $or: [
      { [field]: { $exists: false } }, { [field + '.signedAt']: { $lt: signedAt } }
    ] }, { $set: { [field]: { support, signedAt } } })
    if (!result.matchedCount) fail('A newer vote is already on record.', 409)
    return { supplier, support }
  }

  return { list, apply, vote }
}
