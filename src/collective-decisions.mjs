import { randomUUID } from 'node:crypto'
import { withMarketLock } from './automation.mjs'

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
    if (row.status !== 'open') return row.status
    if (row.rulesVersion !== version) return 'superseded'
    return row.endsAt.getTime() <= now ? 'expired' : 'open'
  }

  function view(row, meeting, wallet, latest) {
    const votes = Object.values(row.votes ?? {})
    const elected = row.electorate.includes(wallet)
    const status = state(row, meeting.room.rulesVersion)
    return { id: row._id, kind: row.kind, service: row.service, title: row.title, description: row.description,
      proposer: row.proposer, agentName: row.agentName, status, endsAt: row.endsAt, applied: Boolean(row.appliedAt),
      yourVote: row.votes?.[wallet]?.choice ?? null, approvals: votes.filter(vote => vote.choice === 'approve').length,
      declines: votes.filter(vote => vote.choice === 'decline').length, needed: Math.floor(row.electorate.length / 2) + 1,
      eligible: row.electorate.length, canVote: status === 'open' && elected && meeting.current,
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
    await announce(meeting.room)
    return view(saved, meeting, row.proposer)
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
      if (!row.electorate.includes(voter)) fail('The voting members were set when the proposal opened.', 403)
      if (row.votes?.[voter]?.choice === choice) return view(row, meeting, voter)
      if (agent && !agent.approved && row.votes?.[voter]) fail('The member already voted on this proposal.', 409)
      if (state(row, meeting.room.rulesVersion) !== 'open') fail('Voting has closed for this proposal.', 409)
      const votes = { ...row.votes, [voter]: { choice, agent: agent?.name, at: new Date() } }
      const needed = Math.floor(row.electorate.length / 2) + 1
      const result = Object.values(votes).filter(vote => vote.choice === choice).length >= needed
        ? { status: choice === 'approve' ? 'approved' : 'declined', closedAt: new Date() } : {}
      await store.collectiveDecisions.updateOne({ _id: row._id, status: 'open' }, { $set: { votes, ...result } })
      await announce(meeting.room)
      return view({ ...row, ...result, votes }, meeting, voter)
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
    return { decision: row._id, communityId: row.communityId, memberWallet: wallet.toLowerCase() }
  }

  async function announcePurchase(communityId) {
    const room = await store.communities.findById(communityId, { visibility: 1 }).lean()
    if (room) await announce(room)
  }

  async function recent(wallet, since, now) {
    const voter = wallet.toLowerCase()
    const members = await store.memberships.find({ wallet: voter, kind: 'person', status: 'active' }, { communityId: 1, rulesVersion: 1 }).lean()
    const membership = new Map(members.map(member => [member.communityId, member.rulesVersion]))
    const rooms = await store.communities.find({ group, agentReads: { $ne: false }, $or: [
      { owner: voter }, { _id: { $in: [...membership.keys()] } }
    ] }, { title: 1, owner: 1, rulesVersion: 1, agentWrites: 1 }).lean()
    const eligible = new Map(rooms.filter(room => room.owner === voter || room.rulesVersion === membership.get(room._id)).map(room => [room._id, room]))
    const rows = await store.collectiveDecisions.find({ group, communityId: { $in: [...eligible.keys()] }, status: 'open', electorate: voter,
      createdAt: { $gte: since, $lt: now }, endsAt: { $gt: now }, ['votes.' + voter]: { $exists: false }
    }).sort({ createdAt: -1 }).limit(10).lean()
    return rows.flatMap(row => {
      const room = eligible.get(row.communityId)
      if (row.rulesVersion !== room.rulesVersion) return []
      return [{ id: row._id, room: room._id.split(':').at(-1), title: row.title, description: row.description,
        collective: room.title, allowsVote: room.agentWrites !== false, at: row.createdAt }]
    })
  }

  return { list, propose, vote, apply, buying, announcePurchase, recent }
}
