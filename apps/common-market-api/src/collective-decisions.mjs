import { randomUUID } from 'node:crypto'
import { withMarketLock } from './automation.mjs'
import { isCollectiveId } from './communities.mjs'

const kinds = ['purchase', 'charter', 'partner', 'general']
const ballots = ['approve', 'decline']
const decisionId = /^[a-z0-9-]{36}$/i
const week = 7 * 86400000

export function createCollectiveDecisions({ group, store, communities, catalog, publish, fail }) {
  function text(value, label, min, max) {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (clean.length < min || clean.length > max) fail(label + ' needs ' + min + ' to ' + max + ' characters.', 400)
    return clean
  }

  function state(row, version, now = Date.now()) {
    if ((row.status === 'open' || row.kind === 'purchase' && row.status === 'approved') && row.rulesVersion !== version) return 'superseded'
    if (row.status !== 'open') return row.status
    return row.endsAt.getTime() <= now ? 'expired' : 'open'
  }

  function electorate(row, meeting) {
    if (row.kind !== 'purchase' || row.status !== 'open') return row.electorate
    return meeting.members.filter(member => member.rulesVersion === row.rulesVersion).map(member => member.wallet)
  }

  function view(row, meeting, wallet, latest) {
    const voters = electorate(row, meeting)
    const votes = voters.flatMap(voter => row.votes?.[voter] ? [row.votes[voter]] : [])
    const elected = voters.includes(wallet)
    const status = state(row, meeting.room.rulesVersion)
    return { id: row._id, kind: row.kind, service: row.service, title: row.title, description: row.description,
      proposer: row.proposer, agentName: row.agentName, status, endsAt: row.endsAt, applied: Boolean(row.appliedAt),
      yourVote: row.votes?.[wallet]?.choice ?? null, approvals: votes.filter(vote => vote.choice === 'approve').length,
      declines: votes.filter(vote => vote.choice === 'decline').length, needed: Math.floor(voters.length / 2) + 1,
      eligible: voters.length, canVote: status === 'open' && elected && meeting.current,
      canApply: status === 'approved' && !row.appliedAt && (row.kind === 'charter' && meeting.viewer.role === 'owner'
        || row.kind === 'partner' && meeting.viewer.staff),
      canBuy: row.kind === 'purchase' && status === 'approved' && meeting.current,
      ...(latest && { latest: { title: latest.title, text: latest.text } }) }
  }

  async function list(id, wallet) {
    const meeting = await communities.meeting(id, wallet)
    const rows = await store.collectiveDecisions.find({ group, communityId: meeting.room._id }).sort({ createdAt: -1 }).limit(24).lean()
    const active = rows.filter(row => row.kind === 'purchase' && row.status === 'approved').map(row => row._id)
    const rounds = active.length ? await store.commerceRounds.find({ group, decision: { $in: active } },
      { decision: 1, events: { $slice: -1 } }).sort({ updatedAt: -1 }).limit(32).lean() : []
    const latest = new Map()
    for (const round of rounds) if (!latest.has(round.decision)) latest.set(round.decision, round.events?.at(-1))
    return { proposals: rows.map(row => view(row, meeting, wallet.toLowerCase(), latest.get(row._id))), canPropose: meeting.current }
  }

  async function announce(room) {
    if (room.visibility === 'public') await publish('c-' + room._id.split(':').at(-1), 'community')
  }

  async function announceDecision(room, kind) {
    await announce(room)
    if (kind === 'purchase' && room.visibility === 'public') await publish('neighborhood', 'bargains')
  }

  function requirePermission(meeting, agent) {
    if (!meeting.current) fail('Accept the current charter before taking part.', 403)
    if (agent && !agent.approved && (meeting.room.agentWrites === false || meeting.room.agentReads === false)) {
      fail('This collective requires human approval for agent decisions.', 403)
    }
  }

  async function propose(id, wallet, input, agent, actionId) {
    const meeting = await communities.meeting(id, wallet)
    requirePermission(meeting, agent)
    if (!kinds.includes(input.kind)) fail('Choose a proposal type.', 400)
    if (input.kind === 'purchase' && !catalog().some(product => product.id === input.service)) fail('Choose a listed service for this purchase.', 400)
    if (input.kind === 'partner') {
      if (!meeting.viewer.staff) fail('A moderator opens a vote on a partner application.', 403)
      if (!decisionId.test(input.organization ?? '') || !await store.memberships.exists({ communityId: meeting.room._id,
        organization: input.organization, kind: 'organization', status: 'pending' })) fail('Choose a pending organization application.', 409)
    }
    const row = {
      _id: actionId ?? randomUUID(), group, communityId: meeting.room._id, kind: input.kind,
      title: text(input.title, 'Proposal title', 3, 90), description: text(input.description, 'Proposal', input.kind === 'charter' ? 12 : 8, 3000),
      ...(input.kind === 'purchase' && { service: input.service }), proposer: wallet.toLowerCase(), agentName: agent?.name,
      ...(input.kind === 'partner' && { organization: input.organization }),
      rulesVersion: meeting.room.rulesVersion,
      electorate: [...new Set(meeting.members.filter(member => member.rulesVersion === meeting.room.rulesVersion).map(member => member.wallet))],
      votes: {}, status: 'open', createdAt: new Date(), endsAt: new Date(Date.now() + week)
    }
    const saved = await store.collectiveDecisions.findOneAndUpdate({ _id: row._id, group, communityId: row.communityId },
      { $setOnInsert: row }, { upsert: true, returnDocument: 'after' }).lean()
    await announceDecision(meeting.room, row.kind)
    return view(saved, meeting, row.proposer)
  }

  async function openPurchase(id, wallet, product, agent, actionId) {
    return withMarketLock(store, 'collective-purchase:' + group + ':' + id + ':' + product.id, 'This collective is opening a buy.', async () => {
      const meeting = await communities.meeting(id, wallet)
      requirePermission(meeting, agent)
      const existing = await store.collectiveDecisions.findOne({ group, communityId: meeting.room._id, kind: 'purchase', service: product.id,
        rulesVersion: meeting.room.rulesVersion, status: { $in: ['open', 'approved'] }, endsAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean()
      if (existing) return { proposal: view(existing, meeting, wallet.toLowerCase()), started: false }
      const label = product.unit + 's from ' + product.name
      const proposal = await propose(id, wallet, { kind: 'purchase', service: product.id, title: 'Group buy for ' + label,
        description: 'Bargain together for ' + label + '. Members choose their own budget and approve their own spending terms.' }, agent, actionId)
      return { proposal, started: true }
    })
  }

  async function find(meeting, proposal) {
    if (!decisionId.test(proposal ?? '')) fail('Choose a valid proposal.', 400)
    const row = await store.collectiveDecisions.findOne({ _id: proposal, group, communityId: meeting.room._id }).lean()
    if (!row) fail('This proposal is unavailable in the collective.', 404)
    return row
  }

  async function vote(id, wallet, proposal, choice, agent) {
    if (!ballots.includes(choice)) fail('Choose approve or decline.', 400)
    return withMarketLock(store, 'collective-vote:' + group + ':' + proposal, 'A vote is processing. Try again shortly.', async () => {
      const meeting = await communities.meeting(id, wallet)
      requirePermission(meeting, agent)
      const row = await find(meeting, proposal)
      const voter = wallet.toLowerCase()
      const voters = electorate(row, meeting)
      if (!voters.includes(voter)) fail('This wallet is outside the electorate for this proposal.', 403)
      if (row.votes?.[voter]?.choice === choice) return view(row, meeting, voter)
      if (agent && !agent.approved && row.votes?.[voter]) fail('The member already voted on this proposal.', 409)
      if (state(row, meeting.room.rulesVersion) !== 'open') fail('Voting has closed for this proposal.', 409)
      const votes = Object.fromEntries(voters.filter(member => row.votes?.[member]).map(member => [member, row.votes[member]]))
      votes[voter] = { choice, agent: agent?.name, at: new Date() }
      const needed = Math.floor(voters.length / 2) + 1
      const result = Object.values(votes).filter(vote => vote.choice === choice).length >= needed
        ? { status: choice === 'approve' ? 'approved' : 'declined', closedAt: new Date() } : {}
      await store.collectiveDecisions.updateOne({ _id: row._id, status: 'open' }, { $set: { votes, electorate: voters, ...result } })
      await announceDecision(meeting.room, row.kind)
      return view({ ...row, ...result, votes, electorate: voters }, meeting, voter)
    })
  }

  async function apply(id, wallet, proposal) {
    return withMarketLock(store, 'collective-vote:' + group + ':' + proposal, 'This proposal is processing.', async () => {
      const meeting = await communities.meeting(id, wallet)
      const row = await find(meeting, proposal)
      if (row.status !== 'approved' || !['charter', 'partner'].includes(row.kind)) fail('Choose an approved change or partner application.', 409)
      if (row.kind === 'charter' && meeting.viewer.role !== 'owner') fail('The collective owner applies approved charter changes.', 403)
      if (row.kind === 'partner' && !meeting.viewer.staff) fail('A moderator applies the approved partner decision.', 403)
      if (!row.appliedAt) {
        if (row.kind === 'charter') {
          if (meeting.room.rulesVersion !== row.rulesVersion + 1 || meeting.room.rules !== row.description) {
            await communities.adoptCharter(id, wallet, row.description, row.rulesVersion)
          }
        } else {
          const application = await store.memberships.findOne({ communityId: meeting.room._id, organization: row.organization,
            kind: 'organization', status: { $in: ['pending', 'active'] } }).lean()
          if (!application) fail('This organization’s application is no longer open.', 409)
          if (application.status === 'pending') {
            if (meeting.room.rulesVersion !== row.rulesVersion) fail('The charter changed after this vote.', 409)
            await communities.decide(id, wallet, application.wallet, 'approve', row.organization)
          }
        }
        row.appliedAt = new Date()
        await store.collectiveDecisions.updateOne({ _id: row._id }, { $set: { appliedAt: row.appliedAt } })
      }
      return view(row, meeting, wallet.toLowerCase())
    })
  }

  async function buying(wallet, proposal, service) {
    if (!decisionId.test(proposal ?? '')) fail('Choose a valid buying proposal.', 400)
    const row = await store.collectiveDecisions.findOne({ _id: proposal, group, kind: 'purchase', service, status: 'approved' }).lean()
    if (!row) fail('Find an approved collective buying proposal for this service.', 404)
    const meeting = await communities.meeting(row.communityId.split(':').at(-1), wallet)
    requirePermission(meeting)
    if (row.rulesVersion !== meeting.room.rulesVersion) fail('Open a new purchase proposal under the current charter.', 409)
    return { decision: row._id, communityId: row.communityId, memberWallet: wallet.toLowerCase() }
  }

  async function announcePurchase(communityId) {
    const room = await store.communities.findById(communityId, { visibility: 1 }).lean()
    if (room) await announceDecision(room, 'purchase')
  }

  async function memberRooms(wallet) {
    if (!wallet) return []
    const voter = wallet.toLowerCase()
    const members = await store.memberships.find({ wallet: voter, kind: 'person', status: 'active' }, { communityId: 1, rulesVersion: 1 }).lean()
    const membership = new Map(members.map(member => [member.communityId, member.rulesVersion]))
    const rooms = await store.communities.find({ group, agentReads: { $ne: false }, $or: [
      { owner: voter }, { _id: { $in: [...membership.keys()] } }
    ] }, { title: 1, owner: 1, rulesVersion: 1, agentWrites: 1, area: 1, visibility: 1, joinPolicy: 1 }).lean()
    return rooms.filter(room => room.owner === voter || room.rulesVersion === membership.get(room._id))
  }

  async function activity({ wallet, area, collective, service } = {}) {
    const voter = wallet?.toLowerCase()
    const [members, publicRooms] = await Promise.all([memberRooms(voter), store.communities.find({ group, visibility: 'public',
      ...(isCollectiveId(collective) ? { _id: group + ':' + collective } : area ? { area } : {}) },
    { title: 1, area: 1, rulesVersion: 1, joinPolicy: 1, visibility: 1 }).sort({ createdAt: -1 }).limit(80).lean()])
    const eligible = new Map(members.map(room => [room._id, room]))
    const rooms = new Map([...publicRooms, ...members.filter(room => !collective || room._id === group + ':' + collective)].map(room => [room._id, room]))
    if (!rooms.size) return []
    const now = new Date()
    const proposals = await store.collectiveDecisions.find({ group, communityId: { $in: [...rooms.keys()] }, kind: 'purchase',
      status: { $in: ['open', 'approved'] }, endsAt: { $gt: now }, ...(service && { service }) }).sort({ createdAt: -1 }).limit(40).lean()
    if (!proposals.length) return []
    const purchases = await store.commerceMandates.find({ group, decision: { $in: proposals.map(row => row._id) },
      $or: [{ status: 'paid' }, { status: { $in: ['open', 'negotiating', 'ordered', 'payment-review'] }, expires: { $gt: now } }] },
    { decision: 1, owner: 1, payer: 1, memberWallet: 1, status: 1 }).lean()
    const products = new Map(catalog().map(product => [product.id, product]))
    return proposals.flatMap(row => {
      const room = rooms.get(row.communityId)
      const product = products.get(row.service)
      if (!product || row.rulesVersion !== room.rulesVersion) return []
      const commitments = []
      for (const purchase of purchases.filter(item => item.decision === row._id)) {
        if (!commitments.some(item => item.owner === purchase.owner || item.payer && item.payer.toLowerCase() === purchase.payer?.toLowerCase()
          || item.memberWallet && item.memberWallet === purchase.memberWallet)) commitments.push(purchase)
      }
      const paid = commitments.filter(purchase => purchase.status === 'paid').length
      const target = eligible.get(room._id)
      const phase = row.status === 'open' ? 'voting' : paid >= product.minimumBuyers ? 'settled'
        : commitments.some(item => item.status === 'negotiating') ? 'negotiating'
          : commitments.some(item => ['ordered', 'payment-review'].includes(item.status)) ? 'payment' : 'committing'
      return [{ id: row._id, collective: room._id.split(':').at(-1), title: room.title, area: room.area,
        service: product.id, supplier: product.name, unit: product.unit, visibility: room.visibility, joinPolicy: room.joinPolicy,
        phase, minimumBuyers: product.minimumBuyers, buyers: commitments.length, member: Boolean(target), allowsAgent: Boolean(target && target.agentWrites !== false),
        yourVote: target ? row.votes?.[voter]?.choice ?? null : null, at: row.closedAt ?? row.createdAt, until: row.endsAt }]
    }).sort((left, right) => Number(right.member) - Number(left.member) || Number(right.area === area) - Number(left.area === area)).slice(0, 12)
  }

  async function recent(wallet, since, now) {
    const voter = wallet.toLowerCase()
    const eligible = new Map((await memberRooms(voter)).map(room => [room._id, room]))
    const rows = await store.collectiveDecisions.find({ group, communityId: { $in: [...eligible.keys()] }, status: 'open',
      $or: [{ kind: 'purchase' }, { electorate: voter }],
      createdAt: { $gte: since, $lt: now }, endsAt: { $gt: now }, ['votes.' + voter]: { $exists: false }
    }).sort({ createdAt: -1 }).limit(10).lean()
    return rows.flatMap(row => {
      const room = eligible.get(row.communityId)
      if (row.rulesVersion !== room.rulesVersion) return []
      return [{ id: row._id, room: room._id.split(':').at(-1), title: row.title, description: row.description,
        collective: room.title, service: row.service, allowsVote: room.agentWrites !== false, at: row.createdAt }]
    })
  }

  return { list, propose, openPurchase, vote, apply, buying, announcePurchase, recent, activity, memberRooms }
}
