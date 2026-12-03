import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { encodeDeployData, getAddress, isAddress, isAddressEqual } from 'viem'

const digest = value => createHash('sha256').update(value).digest('hex')
const lower = value => value?.toLowerCase()
const publicId = room => room._id.split(':').at(-1)
const since = () => new Date()
const channels = ['discussion', 'partners']

export function createCommunities({ group, store, connection, markets, publish, fail }) {
  const roomKey = id => group + ':' + id
  const memberKey = (room, wallet) => room._id + ':' + lower(wallet)
  const signIn = wallet => { if (!wallet) fail('Sign in with your wallet to continue.', 401); return lower(wallet) }
  const announce = (room, type = 'community') => room.visibility === 'public'
    ? publish(type === 'land' ? 'neighborhood' : 'c-' + publicId(room), type) : undefined
  function text(value, label, min, max) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed.length < min || trimmed.length > max) fail(label + ' needs ' + min + ' to ' + max + ' characters.', 400)
    return trimmed
  }
  function policy(input) {
    if (!['public', 'private'].includes(input.visibility) || !['open', 'approval', 'invite'].includes(input.joinPolicy)) {
      fail('Choose a visibility and a joining rule.', 400)
    }
    if (input.visibility === 'private' && input.joinPolicy === 'open') fail('Private collectives use approval or invitations.', 400)
    if (!['west', 'east'].includes(input.area)) fail('Choose a district for the collective hall.', 400)
    return { title: text(input.title, 'Collective name', 3, 64), about: text(input.about, 'Description', 0, 500),
      rules: text(input.rules, 'Charter', 12, 3000), area: input.area, visibility: input.visibility,
      joinPolicy: input.joinPolicy, organizations: input.organizations === true }
  }
  async function get(id) {
    if (typeof id !== 'string' || !/^(?:[a-f0-9-]{36}|0x[a-f0-9]{40})$/.test(id)) fail('Collective unavailable.', 404)
    const room = await store.communities.findById(roomKey(id)).lean()
    if (!room) fail('Collective unavailable.', 404)
    return room
  }
  async function byMarket(address) {
    return store.communities.findOne({ group, market: lower(address) }).lean()
  }
  async function identity(room, wallet) {
    if (!wallet) return { role: null, member: null, staff: false }
    const actor = lower(wallet)
    const member = await store.memberships.findById(memberKey(room, actor)).lean()
    const role = actor === room.owner ? 'owner' : member?.status === 'active'
      ? room.moderators.includes(actor) ? 'moderator' : member.kind === 'organization' ? 'organization' : 'member' : null
    return { member, role, staff: role === 'owner' || role === 'moderator' }
  }
  async function active(room, wallet, channel) {
    const viewer = await identity(room, signIn(wallet))
    if (!viewer.role || (viewer.role === 'organization' && channel === 'discussion')) fail('This conversation is available to eligible members.', 403)
    return viewer
  }
  async function staff(room, wallet) {
    const viewer = await active(room, wallet)
    if (!viewer.staff) fail('A collective moderator must approve this change.', 403)
  }
  async function inviteAccess(room, token, wallet) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token)) return null
    const record = await store.communityInvites.findOne({ _id: digest(token), communityId: room._id, revoked: false,
      expires: { $gt: since() } }).lean()
    return record && (!record.wallet || record.wallet === lower(wallet)) ? record : null
  }
  const summary = room => ({ id: publicId(room), title: room.title, about: room.about, area: room.area,
    visibility: room.visibility, joinPolicy: room.joinPolicy, organizations: room.organizations, market: room.market ?? null })
  const participant = record => ({ wallet: record.wallet, kind: record.kind, name: record.name,
    note: record.note, benefit: record.benefit, status: record.status })

  async function seedMarket(entry) {
    if (await byMarket(entry.address)) return
    const owner = lower(await markets.binding(entry).read('coordinator'))
    await store.communities.updateOne({ _id: roomKey(lower(entry.address)) }, { $setOnInsert: {
      group, market: lower(entry.address), title: entry.title, owner, area: 'east', visibility: 'public', joinPolicy: 'open',
      organizations: true, about: 'Coordinate demand for ' + entry.pack.toLowerCase() + 's and review supplier terms together.',
      rules: 'Use this space to coordinate demand and evaluate offers. Confirm commitments and approved payments through escrow.',
      createdAt: entry.createdAt || since()
    } }, { upsert: true })
  }

  async function directory(wallet) {
    const [publicRooms, memberships, mine] = await Promise.all([
      store.communities.find({ group, visibility: 'public' }).sort({ createdAt: 1, _id: 1 }).limit(80).lean(),
      wallet ? store.memberships.find({ communityId: { $regex: '^' + group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':' },
        wallet: lower(wallet), status: { $in: ['active', 'pending'] } }, { communityId: 1, status: 1 }).limit(80).lean() : [],
      wallet ? store.communities.find({ group, owner: lower(wallet) }).limit(80).lean() : []
    ])
    const owned = new Set(mine.map(item => item._id))
    const others = memberships.length ? await store.communities.find({ group, _id: { $in: memberships.map(item => item.communityId) } }).lean() : []
    const status = new Map(memberships.map(item => [item.communityId, item.status]))
    const joined = [...mine, ...others.filter(item => !owned.has(item._id))]
      .map(room => ({ ...summary(room), membership: owned.has(room._id) ? 'active' : status.get(room._id) }))
    const partners = publicRooms.length ? await store.memberships.find({ communityId: { $in: publicRooms.map(room => room._id) },
      status: 'active', kind: 'organization' }, { communityId: 1, name: 1 }).sort({ createdAt: 1, _id: 1 }).limit(80).lean() : []
    const starts = new Map(publicRooms.map(room => [room._id, room]))
    return { public: publicRooms.map(summary), joined, partners: partners.map(item => ({
      id: item._id, name: item.name, community: publicId(starts.get(item.communityId)), area: starts.get(item.communityId).area
    })) }
  }

  async function detail(id, wallet, token) {
    const room = await get(id)
    const [viewer, invitation] = await Promise.all([identity(room, wallet), inviteAccess(room, token, wallet)])
    if (room.visibility === 'private' && !viewer.role && !invitation && viewer.member?.status !== 'pending') fail('Collective unavailable.', 404)
    const canJoin = !viewer.role && !['removed', 'declined', 'pending'].includes(viewer.member?.status)
    const permitted = inviteAllowed(room, invitation, 'person')
    const partnerAllowed = inviteAllowed(room, invitation, 'organization')
    const members = viewer.role ? await store.memberships.find({ communityId: room._id,
      status: viewer.staff ? { $in: ['active', 'pending', 'declined', 'removed'] } : 'active',
      ...(viewer.role === 'organization' ? { kind: 'organization' } : {}) }).sort({ updatedAt: -1, _id: 1 }).limit(100).lean() : []
    const invites = viewer.staff ? await store.communityInvites.find({ communityId: room._id, revoked: false,
      expires: { $gt: since() } }, { audience: 1, expires: 1, wallet: 1 }).sort({ createdAt: -1 }).limit(20).lean() : []
    return { ...summary(room), rules: room.rules, rulesVersion: room.rulesVersion, owner: viewer.role ? room.owner : undefined,
      viewer: { role: viewer.role, status: viewer.member?.status ?? null, staff: viewer.staff,
        acceptsRules: viewer.staff || viewer.member?.rulesVersion === room.rulesVersion,
        canJoin: canJoin && permitted, canApply: canJoin && room.organizations && partnerAllowed },
      market: viewer.role || room.visibility === 'public' ? room.market ?? null : null,
      people: members.filter(member => member.status === 'active').map(member => ({ ...participant(member),
        role: room.moderators.includes(member.wallet) ? 'moderator' : member.kind === 'person' ? 'member' : 'organization' })),
      requests: viewer.staff ? members.filter(member => member.status !== 'active').map(participant) : [], invites }
  }

  function inviteAllowed(room, invite, kind) {
    const required = room.visibility === 'private' || (kind === 'person' && room.joinPolicy === 'invite')
    return required ? invite?.audience === kind : !invite || invite.audience === kind
  }

  async function create(wallet, body) {
    const actor = signIn(wallet)
    const settings = policy(body)
    if (await store.communities.countDocuments({ group, owner: actor }) >= 8) fail('This wallet already manages eight collectives.', 409)
    const room = await store.communities.create({ _id: roomKey(randomUUID()), group, owner: actor, ...settings })
    await announce(room, 'land')
    return summary(room)
  }

  async function settings(id, wallet, body) {
    const room = await get(id)
    if (room.owner !== signIn(wallet)) fail('The collective owner manages its charter and access.', 403)
    const update = policy(body)
    if (update.visibility !== room.visibility) fail('Choose the visibility when creating a collective.', 409)
    const result = await store.communities.updateOne({ _id: room._id, rulesVersion: room.rulesVersion }, {
      $set: update, ...(update.rules === room.rules ? {} : { $inc: { rulesVersion: 1 } })
    })
    if (!result.matchedCount) fail('The charter has changed. Review the latest version.', 409)
    await announce(room, 'land')
    return detail(id, wallet)
  }

  async function join(id, wallet, body, kind) {
    const actor = signIn(wallet)
    const room = await get(id)
    const { member, role } = await identity(room, actor)
    if (role && member?.kind !== kind && role !== 'owner') fail('You already have a role in this collective.', 409)
    if (body.rulesVersion !== room.rulesVersion) fail('Review and accept the current charter.', 409)
    if (role === 'owner') return detail(id, wallet)
    if (role) {
      await store.memberships.updateOne({ _id: member._id, status: 'active' }, { $set: { rulesVersion: room.rulesVersion } })
      return detail(id, wallet)
    }
    const invitation = await inviteAccess(room, body.invite, actor)
    if (!inviteAllowed(room, invitation, kind)) fail('A valid invitation for this role is needed.', 403)
    if (kind === 'organization' && !room.organizations) fail('Organization applications are closed.', 403)
    if (member && member.status !== 'left') {
      if (member.kind === kind && member.status === 'pending') return detail(id, wallet, body.invite)
      fail('A moderator already has a decision or request for this wallet.', 409)
    }
    const status = kind === 'organization' || room.joinPolicy === 'approval' ? 'pending' : 'active'
    const form = kind === 'organization' ? { name: text(body.name, 'Organization name', 2, 64),
      note: text(body.note, 'Services', 12, 450), benefit: text(body.benefit, 'Benefit for this collective', 12, 450) }
      : { name: text(body.name, 'Display name', 1, 40), note: text(body.note, 'Joining note', 0, 300) }
    const membership = { kind, status, rulesVersion: room.rulesVersion, updatedAt: since(), ...form }
    try {
      if (member) {
        const result = await store.memberships.updateOne({ _id: member._id, status: 'left' }, { $set: membership })
        if (!result.matchedCount) fail('This wallet already has a membership or request.', 409)
      } else await store.memberships.create({ _id: memberKey(room, actor), communityId: room._id, wallet: actor, ...membership })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('This wallet already has a membership or request.', 409)
    }
    await announce(room)
    return detail(id, wallet, body.invite)
  }

  async function issue(id, wallet, body) {
    const room = await get(id)
    await staff(room, wallet)
    if (!['person', 'organization'].includes(body.audience)) fail('Choose who this invitation is for.', 400)
    if (body.audience === 'organization' && !room.organizations) fail('Open organization applications first.', 409)
    if (body.wallet && (typeof body.wallet !== 'string' || !isAddress(body.wallet))) fail('Use a valid recipient wallet address.', 400)
    const recipient = body.wallet ? lower(body.wallet) : null
    const expires = new Date(Date.now() + 7 * 86400000)
    if (await store.communityInvites.countDocuments({ communityId: room._id, revoked: false, expires: { $gt: since() } }) >= 20) {
      fail('Revoke an unused invitation to create another.', 409)
    }
    const token = randomBytes(24).toString('base64url')
    await store.communityInvites.create({ _id: digest(token), communityId: room._id, issuedBy: lower(wallet),
      audience: body.audience, wallet: recipient, expires })
    return { token, expires }
  }

  async function revokeInvite(id, wallet, key) {
    const room = await get(id)
    await staff(room, wallet)
    await store.communityInvites.updateOne({ communityId: room._id, _id: key }, { $set: { revoked: true } })
    return { revoked: true }
  }

  async function decide(id, wallet, subject, decision) {
    const room = await get(id)
    await staff(room, wallet)
    const target = lower(subject)
    if (target === room.owner || (room.moderators.includes(target) && lower(wallet) !== room.owner)) {
      fail('The collective owner manages moderator access.', 403)
    }
    if (['moderator', 'member'].includes(decision)) {
      if (room.owner !== lower(wallet)) fail('Only the owner assigns moderators.', 403)
      const member = await store.memberships.exists({ _id: memberKey(room, target), kind: 'person', status: 'active' })
      if (!member) fail('Choose an active personal member.', 404)
      await store.communities.updateOne({ _id: room._id }, decision === 'moderator'
        ? { $addToSet: { moderators: target } } : { $pull: { moderators: target } })
    } else {
      if (!['approve', 'decline', 'remove'].includes(decision)) fail('Choose an approval or moderation decision.', 400)
      const result = await store.memberships.updateOne({ _id: memberKey(room, target),
        status: decision === 'remove' ? 'active' : { $in: ['pending', 'declined', 'removed'] } },
      { $set: { status: { approve: 'active', decline: 'declined', remove: 'removed' }[decision], updatedAt: since() } })
      if (!result.matchedCount) fail('This request or membership has changed.', 409)
      if (decision === 'remove') await store.communities.updateOne({ _id: room._id }, { $pull: { moderators: target } })
    }
    await announce(room)
    await announce(room, 'land')
    return detail(id, wallet)
  }

  async function leave(id, wallet) {
    const room = await get(id)
    const actor = signIn(wallet)
    if (actor === room.owner) fail('The owner manages this collective.', 403)
    await store.memberships.updateOne({ _id: memberKey(room, actor), status: { $in: ['active', 'pending'] } },
      { $set: { status: 'left', updatedAt: since() } })
    await store.communities.updateOne({ _id: room._id }, { $pull: { moderators: actor } })
    await announce(room)
    await announce(room, 'land')
    return { left: true }
  }

  function channelName(name) {
    if (!channels.includes(name)) fail('Choose a collective conversation.', 400)
    return name
  }
  async function conversation(id, wallet, channel, after) {
    const room = await get(id)
    await active(room, wallet, channelName(channel))
    if (after && !/^[a-f0-9]{24}$/.test(after)) fail('Invalid conversation cursor.', 400)
    const posts = await store.messages.find({ communityId: room._id, channel, ...(after ? { _id: { $gt: after } } : {}) },
      { wallet: 1, name: 1, role: 1, text: 1, createdAt: 1 }).sort({ _id: after ? 1 : -1 }).limit(60).lean()
    return { posts: after ? posts : posts.reverse() }
  }
  async function post(id, wallet, channel, value) {
    const room = await get(id)
    const viewer = await active(room, wallet, channelName(channel))
    if (!viewer.staff && viewer.member.rulesVersion !== room.rulesVersion) fail('Accept the latest charter to post.', 403)
    const content = text(value, 'Message', 1, 1500)
    try {
      await store.messages.create({ communityId: room._id, channel, wallet: lower(wallet), role: viewer.role,
        name: viewer.member?.name ?? 'Collective owner', text: content, bucket: Math.floor(Date.now() / 3000) })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('Give the conversation a moment before posting again.', 429)
    }
    await announce(room)
    return conversation(id, wallet, channel)
  }
  async function removePost(id, wallet, postId) {
    const room = await get(id)
    const viewer = await active(room, wallet)
    if (!/^[a-f0-9]{24}$/.test(postId)) fail('Invalid message.', 400)
    await store.messages.deleteOne({ communityId: room._id, _id: postId, ...(viewer.staff ? {} : { wallet: lower(wallet) }) })
    await announce(room)
    return { removed: true }
  }

  async function deployment(id, wallet, treasurer) {
    const room = await get(id)
    if (room.owner !== signIn(wallet)) fail('The collective owner deploys its escrow.', 403)
    if (room.market) fail('This collective already has an escrow.', 409)
    if (typeof treasurer !== 'string' || !isAddress(treasurer) || isAddressEqual(treasurer, wallet) || /^0x0{40}$/i.test(treasurer)) {
      fail('Choose a separate treasurer wallet.', 400)
    }
    const { abi, bytecode } = connection.artifact
    const buyer = getAddress(wallet)
    return { data: encodeDeployData({ abi, bytecode: bytecode.object, args: [buyer, buyer, getAddress(treasurer), buyer, 0] }), value: '0x0' }
  }
  async function attach(id, wallet, body) {
    const request = await deployment(id, wallet, body.treasurer)
    if (!/^0x[0-9a-f]{64}$/i.test(body.hash ?? '')) fail('Supply the confirmed escrow deployment hash.', 400)
    const [receipt, transaction] = await Promise.all([
      connection.client.getTransactionReceipt({ hash: body.hash }), connection.client.getTransaction({ hash: body.hash })
    ])
    if (!receipt.contractAddress || receipt.status !== 'success' || transaction.to || !isAddressEqual(transaction.from, wallet)
      || transaction.input.toLowerCase() !== request.data.toLowerCase()) fail('Confirm this collective’s escrow deployment first.', 400)
    const room = await get(id)
    const contract = lower(receipt.contractAddress)
    const linked = await byMarket(contract)
    if (linked && linked._id !== room._id) fail('This escrow is linked to another collective.', 409)
    await markets.register({ address: contract, title: room.visibility === 'private' ? 'Community escrow' : room.title,
      pack: text(body.pack, 'Purchasing unit', 2, 48), deployedBlock: receipt.blockNumber, listed: false })
    try {
      const result = await store.communities.updateOne({ _id: room._id, market: { $exists: false } }, { $set: { market: contract } })
      if (!result.matchedCount) fail('An escrow is already linked to this collective.', 409)
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('This escrow is linked to another collective.', 409)
    }
    await announce(room, 'land')
    return detail(id, wallet)
  }

  return { seedMarket, directory, create, get, byMarket, detail, settings, join, issue, revokeInvite, decide, leave,
    conversation, post, removePost, deployment, attach, identity }
}
